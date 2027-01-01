-- Self-serve email-token venue claim verification, rejected resubmission RLS,
-- automatic venue_staff admin provisioning, and immutable venue_claim_events audit trail.
--
-- Requirements covered:
--   1. Single-use, <=30m hashed verification tokens bound to (claim_id, user_id)
--      in public.venue_claim_verification_tokens (no signInWithOtp session switch).
--   2. Rejected claimants can resubmit their own claim back to pending (clearing reviewed_at).
--   3. Transitioning any claim to verified idempotently provisions venue_staff(role='admin')
--      and keeps venues.claim_verified in sync. Pending/rejected never grant access.
--   4. Immutable public.venue_claim_events audit trail on submitted, resubmitted,
--      email_confirmed, verified, and rejected transitions.
--   5. Rate-limit bucket 'venue_claim_resend' added to assert_api_rate_limit registry.
--
-- Verify with: supabase/verify/venue_claim_verification_and_audit.sql

-- ============================================================
-- 1. Single-use work-email verification tokens
-- ============================================================
CREATE TABLE IF NOT EXISTS public.venue_claim_verification_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    claim_id UUID NOT NULL REFERENCES public.venue_claims(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    work_email TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT TIMEZONE('utc'::text, NOW())
);

CREATE INDEX IF NOT EXISTS idx_venue_claim_verification_tokens_claim_id
    ON public.venue_claim_verification_tokens (claim_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_venue_claim_verification_tokens_user_id
    ON public.venue_claim_verification_tokens (user_id);

ALTER TABLE public.venue_claim_verification_tokens ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.venue_claim_verification_tokens FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.venue_claim_verification_tokens IS
    'Hashed single-use work-email verification tokens bound to (claim_id, user_id). No direct client access; managed via SECURITY DEFINER RPCs.';

-- ============================================================
-- 2. Immutable venue_claim_events audit trail
-- ============================================================
CREATE TABLE IF NOT EXISTS public.venue_claim_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    claim_id UUID NOT NULL REFERENCES public.venue_claims(id) ON DELETE CASCADE,
    venue_id UUID NOT NULL REFERENCES public.venues(id) ON DELETE CASCADE,
    actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    event_type TEXT NOT NULL
        CHECK (event_type IN ('submitted', 'resubmitted', 'email_confirmed', 'verified', 'rejected')),
    reason TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT TIMEZONE('utc'::text, NOW())
);

CREATE INDEX IF NOT EXISTS idx_venue_claim_events_claim_id
    ON public.venue_claim_events (claim_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_venue_claim_events_venue_id
    ON public.venue_claim_events (venue_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_venue_claim_events_actor_id
    ON public.venue_claim_events (actor_id);

ALTER TABLE public.venue_claim_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "venue_claim_events_select_own_or_admin" ON public.venue_claim_events;
CREATE POLICY "venue_claim_events_select_own_or_admin"
    ON public.venue_claim_events
    FOR SELECT
    TO authenticated
    USING (
        (SELECT public.is_admin())
        OR EXISTS (
            SELECT 1
            FROM public.venue_claims c
            WHERE c.id = venue_claim_events.claim_id
              AND c.user_id = (SELECT auth.uid())
        )
    );

REVOKE ALL ON TABLE public.venue_claim_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.venue_claim_events TO authenticated;

CREATE OR REPLACE FUNCTION public.venue_claim_events_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    RAISE EXCEPTION 'venue_claim_events is append-only and cannot be modified or deleted'
        USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION public.venue_claim_events_immutable() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.venue_claim_events_immutable() TO service_role;

DROP TRIGGER IF EXISTS venue_claim_events_prevent_mutation ON public.venue_claim_events;
CREATE TRIGGER venue_claim_events_prevent_mutation
    BEFORE UPDATE OR DELETE ON public.venue_claim_events
    FOR EACH ROW
    EXECUTE FUNCTION public.venue_claim_events_immutable();

-- ============================================================
-- 3. Allow rejected claimants to resubmit back to pending
--    and guard non-admin writes against forging verification fields
-- ============================================================
DROP POLICY IF EXISTS "venue_claims_update_own_pending" ON public.venue_claims;
DROP POLICY IF EXISTS "venue_claims_update_own_pending_or_rejected" ON public.venue_claims;
CREATE POLICY "venue_claims_update_own_pending_or_rejected"
    ON public.venue_claims
    FOR UPDATE
    TO authenticated
    USING (auth.uid() = user_id AND status IN ('pending', 'rejected'))
    WITH CHECK (auth.uid() = user_id AND status = 'pending');

CREATE OR REPLACE FUNCTION public.venue_claims_guard_claimant_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP <> 'UPDATE' THEN
        RETURN NEW;
    END IF;

    -- Admins, service_role, and SECURITY DEFINER RPCs (running as table owner)
    -- may set verified/rejected status, reviewed_at, and work_email_confirmed_at.
    IF public.is_admin()
        OR coalesce(auth.role(), '') = 'service_role'
        OR current_user IN ('postgres', 'supabase_admin', 'service_role')
    THEN
        RETURN NEW;
    END IF;

    -- Claimants cannot self-verify or forge confirmation/review timestamps.
    NEW.status := 'pending';
    NEW.reviewed_at := NULL;
    IF lower(btrim(COALESCE(NEW.work_email, ''))) IS DISTINCT FROM lower(btrim(COALESCE(OLD.work_email, ''))) THEN
        NEW.work_email_confirmed_at := NULL;
    ELSE
        NEW.work_email_confirmed_at := OLD.work_email_confirmed_at;
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.venue_claims_guard_claimant_update() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.venue_claims_guard_claimant_update() TO service_role;

DROP TRIGGER IF EXISTS venue_claims_guard_claimant_update ON public.venue_claims;
CREATE TRIGGER venue_claims_guard_claimant_update
    BEFORE UPDATE ON public.venue_claims
    FOR EACH ROW
    EXECUTE FUNCTION public.venue_claims_guard_claimant_update();

-- ============================================================
-- 4. Provision venue_staff(role='admin') on claim verification
-- ============================================================
CREATE OR REPLACE FUNCTION public.sync_venue_claim_verified()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    target_id uuid;
BEGIN
    target_id := COALESCE(NEW.venue_id, OLD.venue_id);
    IF target_id IS NULL THEN
        RETURN COALESCE(NEW, OLD);
    END IF;

    UPDATE public.venues
    SET claim_verified = EXISTS (
        SELECT 1
        FROM public.venue_claims
        WHERE venue_id = target_id
          AND status = 'verified'
    )
    WHERE id = target_id;

    -- Whenever a claim transitions to (or is inserted as) verified,
    -- idempotently provision a venue_staff admin membership.
    IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.status = 'verified' THEN
        INSERT INTO public.venue_staff (venue_id, user_id, role)
        VALUES (NEW.venue_id, NEW.user_id, 'admin')
        ON CONFLICT (venue_id, user_id) DO UPDATE
        SET role = 'admin';
    END IF;

    RETURN COALESCE(NEW, OLD);
END;
$$;

-- Backfill venue_staff admin memberships for any existing verified claims.
INSERT INTO public.venue_staff (venue_id, user_id, role)
SELECT c.venue_id, c.user_id, 'admin'
FROM public.venue_claims c
WHERE c.status = 'verified'
ON CONFLICT (venue_id, user_id) DO UPDATE
SET role = 'admin';

-- ============================================================
-- 5. Audit lifecycle trigger on venue_claims -> venue_claim_events
-- ============================================================
CREATE OR REPLACE FUNCTION public.audit_venue_claim_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor uuid;
BEGIN
    v_actor := COALESCE(auth.uid(), NEW.user_id);

    IF TG_OP = 'INSERT' THEN
        INSERT INTO public.venue_claim_events (claim_id, venue_id, actor_id, event_type, reason, metadata)
        VALUES (
            NEW.id,
            NEW.venue_id,
            v_actor,
            'submitted',
            NULL,
            jsonb_build_object(
                'status', NEW.status,
                'work_email', NEW.work_email
            )
        );

        IF NEW.work_email_confirmed_at IS NOT NULL THEN
            INSERT INTO public.venue_claim_events (claim_id, venue_id, actor_id, event_type, reason, metadata)
            VALUES (
                NEW.id,
                NEW.venue_id,
                v_actor,
                'email_confirmed',
                NULL,
                jsonb_build_object('work_email', NEW.work_email)
            );
        END IF;

        IF NEW.status = 'verified' THEN
            INSERT INTO public.venue_claim_events (claim_id, venue_id, actor_id, event_type, reason, metadata)
            VALUES (
                NEW.id,
                NEW.venue_id,
                v_actor,
                'verified',
                NEW.notes,
                jsonb_build_object('work_email', NEW.work_email)
            );
        END IF;

        RETURN NEW;
    END IF;

    -- UPDATE transitions
    IF OLD.status = 'rejected' AND NEW.status = 'pending' THEN
        INSERT INTO public.venue_claim_events (claim_id, venue_id, actor_id, event_type, reason, metadata)
        VALUES (
            NEW.id,
            NEW.venue_id,
            v_actor,
            'resubmitted',
            NULL,
            jsonb_build_object(
                'work_email', NEW.work_email,
                'previous_notes', OLD.notes
            )
        );
    END IF;

    IF OLD.work_email_confirmed_at IS NULL AND NEW.work_email_confirmed_at IS NOT NULL THEN
        INSERT INTO public.venue_claim_events (claim_id, venue_id, actor_id, event_type, reason, metadata)
        VALUES (
            NEW.id,
            NEW.venue_id,
            v_actor,
            'email_confirmed',
            NULL,
            jsonb_build_object('work_email', NEW.work_email)
        );
    END IF;

    IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'verified' THEN
        INSERT INTO public.venue_claim_events (claim_id, venue_id, actor_id, event_type, reason, metadata)
        VALUES (
            NEW.id,
            NEW.venue_id,
            v_actor,
            'verified',
            NEW.notes,
            jsonb_build_object(
                'work_email', NEW.work_email,
                'work_email_confirmed_at', NEW.work_email_confirmed_at
            )
        );
    END IF;

    IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'rejected' THEN
        INSERT INTO public.venue_claim_events (claim_id, venue_id, actor_id, event_type, reason, metadata)
        VALUES (
            NEW.id,
            NEW.venue_id,
            v_actor,
            'rejected',
            NEW.notes,
            jsonb_build_object('work_email', NEW.work_email)
        );
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.audit_venue_claim_lifecycle() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.audit_venue_claim_lifecycle() TO service_role;

DROP TRIGGER IF EXISTS venue_claims_audit_lifecycle ON public.venue_claims;
CREATE TRIGGER venue_claims_audit_lifecycle
    AFTER INSERT OR UPDATE ON public.venue_claims
    FOR EACH ROW
    EXECUTE FUNCTION public.audit_venue_claim_lifecycle();

-- ============================================================
-- 6. SECURITY DEFINER RPCs for single-use work-email tokens
-- ============================================================
CREATE OR REPLACE FUNCTION public.create_venue_claim_verification_token(
    p_claim_id UUID,
    p_work_email TEXT,
    p_token_hash TEXT,
    p_ttl_minutes INTEGER DEFAULT 30
)
RETURNS public.venue_claim_verification_tokens
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller UUID := auth.uid();
    v_claim public.venue_claims;
    v_email TEXT;
    v_ttl INTEGER;
    v_row public.venue_claim_verification_tokens;
BEGIN
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'Sign in required to create a verification token'
            USING ERRCODE = '42501';
    END IF;

    v_email := lower(btrim(COALESCE(p_work_email, '')));
    IF v_email = '' OR position('@' IN v_email) = 0 THEN
        RAISE EXCEPTION 'Valid work email is required'
            USING ERRCODE = '22023';
    END IF;

    IF p_token_hash IS NULL OR length(btrim(p_token_hash)) < 32 THEN
        RAISE EXCEPTION 'Invalid token hash'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_claim
    FROM public.venue_claims
    WHERE id = p_claim_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Claim not found'
            USING ERRCODE = 'P0002';
    END IF;

    IF v_claim.user_id <> v_caller THEN
        RAISE EXCEPTION 'You can only request verification for your own claim'
            USING ERRCODE = '42501';
    END IF;

    IF v_claim.status <> 'pending' THEN
        RAISE EXCEPTION 'Only pending claims can request email verification'
            USING ERRCODE = 'P0001';
    END IF;

    -- Tokens must expire within 30 minutes.
    v_ttl := GREATEST(1, LEAST(COALESCE(p_ttl_minutes, 30), 30));

    -- Invalidate any earlier unconsumed tokens for this claim.
    UPDATE public.venue_claim_verification_tokens
    SET consumed_at = pg_catalog.timezone('utc', pg_catalog.now())
    WHERE claim_id = p_claim_id
      AND consumed_at IS NULL;

    INSERT INTO public.venue_claim_verification_tokens (
        claim_id,
        user_id,
        work_email,
        token_hash,
        expires_at
    )
    VALUES (
        p_claim_id,
        v_caller,
        v_email,
        btrim(p_token_hash),
        pg_catalog.timezone('utc', pg_catalog.now()) + make_interval(mins => v_ttl)
    )
    RETURNING * INTO v_row;

    RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.create_venue_claim_verification_token(UUID, TEXT, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_venue_claim_verification_token(UUID, TEXT, TEXT, INTEGER) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.confirm_venue_claim_email_token(
    p_token_hash TEXT
)
RETURNS public.venue_claims
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_caller UUID := auth.uid();
    v_token public.venue_claim_verification_tokens;
    v_claim public.venue_claims;
    v_venue public.venues;
    v_work_domain TEXT;
    v_match_domains TEXT[];
    v_now TIMESTAMPTZ := pg_catalog.timezone('utc', pg_catalog.now());
BEGIN
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'Sign in required to confirm a work-email verification link'
            USING ERRCODE = '42501';
    END IF;

    IF p_token_hash IS NULL OR length(btrim(p_token_hash)) < 32 THEN
        RAISE EXCEPTION 'Invalid verification token'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_token
    FROM public.venue_claim_verification_tokens
    WHERE token_hash = btrim(p_token_hash)
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Verification link is invalid or has expired'
            USING ERRCODE = 'P0002';
    END IF;

    IF v_token.user_id <> v_caller THEN
        RAISE EXCEPTION 'This verification link belongs to a different account'
            USING ERRCODE = '42501';
    END IF;

    IF v_token.consumed_at IS NOT NULL THEN
        RAISE EXCEPTION 'Verification link has already been used'
            USING ERRCODE = 'P0001';
    END IF;

    IF v_token.expires_at <= v_now THEN
        RAISE EXCEPTION 'Verification link has expired — request a new link'
            USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_claim
    FROM public.venue_claims
    WHERE id = v_token.claim_id
    FOR UPDATE;

    IF NOT FOUND OR v_claim.user_id <> v_caller THEN
        RAISE EXCEPTION 'Claim not found for this account'
            USING ERRCODE = '42501';
    END IF;

    -- Single-use: mark consumed before updating claim.
    UPDATE public.venue_claim_verification_tokens
    SET consumed_at = v_now
    WHERE id = v_token.id;

    IF v_claim.status = 'verified' THEN
        RETURN v_claim;
    END IF;

    IF v_claim.status <> 'pending' THEN
        RAISE EXCEPTION 'Only pending claims can be confirmed'
            USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_venue
    FROM public.venues
    WHERE id = v_claim.venue_id;

    v_work_domain := public.normalize_owner_domain(v_token.work_email);
    v_match_domains := CASE
        WHEN FOUND THEN public.venue_owner_match_domains(v_venue)
        ELSE ARRAY[]::TEXT[]
    END;

    IF v_work_domain IS NOT NULL AND v_match_domains IS NOT NULL AND (v_work_domain = ANY (v_match_domains)) THEN
        UPDATE public.venue_claims
        SET status = 'verified',
            work_email = v_token.work_email,
            work_email_confirmed_at = v_now,
            reviewed_at = v_now,
            notes = COALESCE(NULLIF(notes, ''), 'Verified via work-email domain match')
        WHERE id = v_claim.id
        RETURNING * INTO v_claim;
    ELSE
        -- Email is confirmed, but domain does not match venue website: stays pending.
        UPDATE public.venue_claims
        SET work_email = v_token.work_email,
            work_email_confirmed_at = v_now
        WHERE id = v_claim.id
        RETURNING * INTO v_claim;
    END IF;

    RETURN v_claim;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_venue_claim_email_token(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_venue_claim_email_token(TEXT) TO authenticated, service_role;

-- ============================================================
-- 7. Add 'venue_claim_resend' to assert_api_rate_limit registry
--    Preserves SECURITY DEFINER, empty search_path, and grants.
-- ============================================================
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
            ('venue_claim_resend', 5, 3600),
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
