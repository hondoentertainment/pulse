-- RLS tightening, foreign-key covering indexes, duplicate-index cleanup,
-- and a Postgres write rate limiter.
--
-- Apply on xeldqwhztcnnvazmshzh only after Kyle says so.
-- Does not ALTER ROLE anon, authenticated, service_role, or authenticator.
-- Hosted migrations run as postgres, which is not a superuser.
-- Verify with supabase/verify/security_indexes_and_write_rate_limit.sql.
--
-- events has no owner column. There is no user_id, created_by, organizer,
-- or host_id. The in-memory VenueEvent.createdByUserId is not stored.
-- INSERT used to be WITH CHECK (true) for every authenticated user.
-- This scopes inserts to the venue the caller actually owns or staffs
-- (verified venue_claims, or venue_staff), plus is_admin(). Service role
-- bypasses RLS, so ticketing jobs that write events with the service key
-- are unchanged. Public SELECT is unchanged.
--
-- venue_staff_read_own_or_venue and venue_staff_admin_write select
-- venue_staff from inside a venue_staff policy, which recurses for
-- every authenticated read. Owner report triage and this events policy
-- both look at venue_staff, so the lookup goes through a security
-- definer helper that checks auth.uid() and does not re-enter RLS.

-- ============================================================
-- 1. Staff lookup that does not recurse through venue_staff RLS
-- ============================================================

CREATE OR REPLACE FUNCTION public.caller_venue_staff_role(p_venue_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT s.role
    FROM public.venue_staff s
    WHERE s.venue_id = p_venue_id
      AND s.user_id = (SELECT auth.uid())
    LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.caller_venue_staff_role(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.caller_venue_staff_role(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.caller_venue_staff_role(uuid) IS
    'Role of auth.uid() on one venue, or null. Security definer so venue_staff policies can call it without recursing. EXECUTE: authenticated, service_role.';

DROP POLICY IF EXISTS "venue_staff_read_own_or_venue" ON public.venue_staff;
CREATE POLICY "venue_staff_read_own_or_venue"
    ON public.venue_staff
    FOR SELECT
    TO authenticated
    USING (
        user_id = (SELECT auth.uid())
        OR public.caller_venue_staff_role(venue_id) IS NOT NULL
    );

DROP POLICY IF EXISTS "venue_staff_admin_write" ON public.venue_staff;
CREATE POLICY "venue_staff_admin_write"
    ON public.venue_staff
    FOR ALL
    TO authenticated
    USING (public.caller_venue_staff_role(venue_id) = 'admin')
    WITH CHECK (public.caller_venue_staff_role(venue_id) = 'admin');

-- ============================================================
-- 2. events INSERT — venue staff / verified claimant only
-- ============================================================

DROP POLICY IF EXISTS "Authenticated users can insert events." ON public.events;
DROP POLICY IF EXISTS "events_insert_venue_staff" ON public.events;

CREATE POLICY "events_insert_venue_staff"
    ON public.events
    FOR INSERT
    TO authenticated
    WITH CHECK (
        (SELECT public.is_admin())
        OR EXISTS (
            SELECT 1
            FROM public.venue_claims c
            WHERE c.venue_id = events.venue_id
              AND c.user_id = (SELECT auth.uid())
              AND c.status = 'verified'
        )
        OR EXISTS (
            SELECT 1
            FROM public.venue_staff s
            WHERE s.venue_id = events.venue_id
              AND s.user_id = (SELECT auth.uid())
        )
    );

GRANT SELECT ON public.events TO anon, authenticated;
GRANT INSERT ON public.events TO authenticated;

-- ============================================================
-- 3. pulse_reports owner update — status / resolution only
--    Policies are row-level. A BEFORE UPDATE trigger freezes
--    pulse_id, reporter_id, and the rest of the identity columns.
-- ============================================================

DROP POLICY IF EXISTS "pulse_reports_owner_update" ON public.pulse_reports;
CREATE POLICY "pulse_reports_owner_update"
    ON public.pulse_reports
    FOR UPDATE
    TO authenticated
    USING (
        EXISTS (
            SELECT 1
            FROM public.pulses p
            WHERE p.id = pulse_id
              AND (
                  EXISTS (
                      SELECT 1
                      FROM public.venue_claims c
                      WHERE c.venue_id = p.venue_id
                        AND c.user_id = (SELECT auth.uid())
                        AND c.status = 'verified'
                  )
                  OR EXISTS (
                      SELECT 1
                      FROM public.venue_staff s
                      WHERE s.venue_id = p.venue_id
                        AND s.user_id = (SELECT auth.uid())
                  )
              )
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1
            FROM public.pulses p
            WHERE p.id = pulse_id
              AND (
                  EXISTS (
                      SELECT 1
                      FROM public.venue_claims c
                      WHERE c.venue_id = p.venue_id
                        AND c.user_id = (SELECT auth.uid())
                        AND c.status = 'verified'
                  )
                  OR EXISTS (
                      SELECT 1
                      FROM public.venue_staff s
                      WHERE s.venue_id = p.venue_id
                        AND s.user_id = (SELECT auth.uid())
                  )
              )
        )
    );

CREATE OR REPLACE FUNCTION public.pulse_reports_preserve_identity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP <> 'UPDATE' THEN
        RETURN NEW;
    END IF;
    -- Admins, the service role, and the migration role may correct any column.
    -- Venue owners and staff may change status and resolution fields only.
    IF public.is_admin()
        OR coalesce(auth.role(), '') = 'service_role'
        OR current_user IN ('postgres', 'supabase_admin', 'service_role')
    THEN
        RETURN NEW;
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id
        OR NEW.reporter_id IS DISTINCT FROM OLD.reporter_id
        OR NEW.pulse_id IS DISTINCT FROM OLD.pulse_id
        OR NEW.reason IS DISTINCT FROM OLD.reason
        OR NEW.details IS DISTINCT FROM OLD.details
        OR NEW.created_at IS DISTINCT FROM OLD.created_at
    THEN
        RAISE EXCEPTION 'venue owners can only change status and resolution fields'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.pulse_reports_preserve_identity() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pulse_reports_preserve_identity() TO service_role;

DROP TRIGGER IF EXISTS pulse_reports_preserve_identity ON public.pulse_reports;
CREATE TRIGGER pulse_reports_preserve_identity
    BEFORE UPDATE ON public.pulse_reports
    FOR EACH ROW
    EXECUTE FUNCTION public.pulse_reports_preserve_identity();

COMMENT ON FUNCTION public.pulse_reports_preserve_identity() IS
    'Blocks venue-owner updates of pulse_reports identity columns. Status, reviewed_at, and resolution_note stay writable. Not an app RPC.';

-- ============================================================
-- 4. Covering indexes for foreign keys the performance advisor flags.
--    "Covering" here means the index's leading columns match the FK
--    (lint 0001_unindexed_foreign_keys), not an INCLUDE index.
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_arrival_watches_user_id
    ON public.arrival_watches (user_id);
CREATE INDEX IF NOT EXISTS idx_arrival_watches_venue_id
    ON public.arrival_watches (venue_id);
CREATE INDEX IF NOT EXISTS idx_contact_verification_codes_user_id
    ON public.contact_verification_codes (user_id);
CREATE INDEX IF NOT EXISTS idx_creator_verification_requests_reviewed_by
    ON public.creator_verification_requests (reviewed_by_user_id);
CREATE INDEX IF NOT EXISTS idx_crew_tonight_venue_id
    ON public.crew_tonight (venue_id);
CREATE INDEX IF NOT EXISTS idx_notifications_pulse_id
    ON public.notifications (pulse_id);
CREATE INDEX IF NOT EXISTS idx_notifications_recommended_venue_id
    ON public.notifications (recommended_venue_id);
CREATE INDEX IF NOT EXISTS idx_notifications_venue_id
    ON public.notifications (venue_id);
CREATE INDEX IF NOT EXISTS idx_pulse_agrees_user_id
    ON public.pulse_agrees (user_id);
CREATE INDEX IF NOT EXISTS idx_pulses_hidden_by
    ON public.pulses (hidden_by);
CREATE INDEX IF NOT EXISTS idx_safety_audit_session_id
    ON public.safety_audit (session_id);
CREATE INDEX IF NOT EXISTS idx_safety_sessions_destination_venue_id
    ON public.safety_sessions (destination_venue_id);
CREATE INDEX IF NOT EXISTS idx_scout_applications_user_id
    ON public.scout_applications (user_id);
CREATE INDEX IF NOT EXISTS idx_tickets_scanned_by_user_id
    ON public.tickets (scanned_by_user_id);
CREATE INDEX IF NOT EXISTS idx_tickets_scanned_venue_id
    ON public.tickets (scanned_venue_id);
CREATE INDEX IF NOT EXISTS idx_tickets_transferable_to_user_id
    ON public.tickets (transferable_to_user_id);
CREATE INDEX IF NOT EXISTS idx_trusted_rides_session_id
    ON public.trusted_rides (session_id);
CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked_user_id
    ON public.user_blocks (blocked_user_id);
CREATE INDEX IF NOT EXISTS idx_venue_door_pins_pinned_by
    ON public.venue_door_pins (pinned_by);
CREATE INDEX IF NOT EXISTS idx_venue_live_reports_user_id
    ON public.venue_live_reports (user_id);
CREATE INDEX IF NOT EXISTS idx_venue_owner_replies_user_id
    ON public.venue_owner_replies (user_id);

-- ============================================================
-- 5. Drop duplicate indexes. Keep the constraint-backed index when
--    the pair has one.
--    referral_codes: idx_referral_codes_code duplicates referral_codes_pkey.
--    venue_staff: idx_venue_staff_user duplicates idx_venue_staff_user_id.
--      The primary key is (venue_id, user_id), a different key, so it is
--      not one of the identical pair. Keep the earlier user_id index.
--    venues pulse_score: idx_venues_pulse_score_desc duplicates
--      idx_venues_pulse_score. Neither is a constraint. Keep the original.
-- ============================================================

DROP INDEX IF EXISTS public.idx_referral_codes_code;
DROP INDEX IF EXISTS public.idx_venue_staff_user;
DROP INDEX IF EXISTS public.idx_venues_pulse_score_desc;

-- ============================================================
-- 6. Write rate limit. Same shape as assert_pulse_rate_limit:
--    security definer, empty search_path, auth.uid() required,
--    EXECUTE granted to authenticated and service_role only.
--    The caller names a bucket. Limit and window come from the registry
--    inside the function, so a direct RPC cannot widen them.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.api_write_rate_limits (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    bucket text NOT NULL,
    subject uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT pg_catalog.timezone('utc', pg_catalog.now())
);

CREATE INDEX IF NOT EXISTS idx_api_write_rate_limits_lookup
    ON public.api_write_rate_limits (bucket, subject, created_at DESC);

ALTER TABLE public.api_write_rate_limits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.api_write_rate_limits FROM PUBLIC, anon, authenticated, service_role;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM pg_class
        WHERE relname = 'api_write_rate_limits_id_seq'
          AND relkind = 'S'
    ) THEN
        EXECUTE 'REVOKE ALL ON SEQUENCE public.api_write_rate_limits_id_seq FROM PUBLIC, anon, authenticated, service_role';
    END IF;
END $$;

COMMENT ON TABLE public.api_write_rate_limits IS
    'Fixed-window hits for API write rate limits. No policies: anon and authenticated cannot read or write it. assert_api_rate_limit is security definer and writes as the owner.';

DROP FUNCTION IF EXISTS public.assert_api_rate_limit(text, integer, integer);

CREATE OR REPLACE FUNCTION public.assert_api_rate_limit(p_bucket text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    caller uuid := auth.uid();
    hit_count integer;
    bucket_limit integer;
    window_seconds integer;
BEGIN
    IF caller IS NULL THEN
        RAISE EXCEPTION 'Sign in required'
            USING ERRCODE = '42501';
    END IF;

    -- Server-owned registry. Callers cannot pass a limit or a window.
    SELECT max_hits, window_sec
    INTO bucket_limit, window_seconds
    FROM (
        VALUES
            ('moderation_check', 60, 60),
            ('pulse_create', 5, 600),
            ('pulse_report', 3, 3600),
            ('venue_claim', 5, 3600),
            ('default_write', 30, 60),
            ('video_publish', 3, 3600),
            ('video_report', 3, 3600),
            ('video_upload', 10, 3600),
            ('ticketing_purchase', 20, 60),
            ('ticketing_cancel', 10, 60),
            ('ticketing_verify', 30, 30),
            ('reservation_request', 30, 60),
            ('concierge_chat', 5, 60)
    ) AS registry(bucket_name, max_hits, window_sec)
    WHERE bucket_name = p_bucket;

    IF bucket_limit IS NULL THEN
        RAISE EXCEPTION 'invalid rate limit'
            USING ERRCODE = '22023';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(caller::text || ':' || p_bucket, 0)
    );

    DELETE FROM public.api_write_rate_limits
    WHERE bucket = p_bucket
      AND subject = caller
      AND created_at <= pg_catalog.timezone('utc', pg_catalog.now())
          - make_interval(secs => window_seconds);

    SELECT count(*) INTO hit_count
    FROM public.api_write_rate_limits
    WHERE bucket = p_bucket
      AND subject = caller;

    IF hit_count >= bucket_limit THEN
        RAISE EXCEPTION 'rate_limited'
            USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.api_write_rate_limits (bucket, subject)
    VALUES (p_bucket, caller);

    RETURN bucket_limit - hit_count - 1;
END;
$$;

REVOKE ALL ON FUNCTION public.assert_api_rate_limit(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assert_api_rate_limit(text) TO authenticated, service_role;

COMMENT ON FUNCTION public.assert_api_rate_limit(text) IS
    'Signed-in fixed-window write limiter. Requires auth.uid(). The bucket name selects a server-owned limit and window. Returns remaining hits. Raises P0001 rate_limited. EXECUTE: authenticated, service_role.';
