-- Harden partner RLS, unify RBAC, and add append-only partner_audit_log
--
-- Forward migration covering:
--   1. BEFORE UPDATE column-protection triggers on `creator_profiles` and `tickets`
--      so authenticated clients cannot self-escalate tiers, earnings, payout accounts,
--      or ticket payment/refund states via direct Supabase REST PATCH calls.
--   2. Reconcile `venue_staff.role` to canonical enum ('owner', 'admin', 'manager', 'door'),
--      migrating existing 'staff' rows to 'door', and update `venue_staff_admin_write`
--      so both 'owner' and 'admin' can manage venue rosters.
--   3. Remove the global `app_metadata.role = 'venue_staff'` JWT bypass from
--      `tickets_scan_update_staff` RLS so scans strictly require a matching
--      (venue_id, user_id) row in `venue_staff`.
--   4. Add `reviewed_by UUID REFERENCES auth.users(id)` (with covering indexes) to
--      `venue_claims` and `pulse_reports`, tighten `pulse_reports_owner_update`
--      to ('owner', 'admin', 'manager') + status = 'dismissed' only, and add
--      `public.is_platform_moderator()` so verified moderators can triage claims/reports.
--   5. Create append-only `public.partner_audit_log` with RLS + immutability trigger
--      blocking UPDATE and DELETE for all non-service roles.
--
-- Does not ALTER ROLE anon, authenticated, service_role, or authenticator.

-- ============================================================
-- 0. Platform moderator / admin helper (search_path locked)
-- ============================================================

CREATE OR REPLACE FUNCTION public.is_platform_moderator()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT public.is_admin()
        OR COALESCE((auth.jwt() -> 'app_metadata' ->> 'role'), '') = 'moderator'
$$;

REVOKE ALL ON FUNCTION public.is_platform_moderator() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_platform_moderator() TO authenticated, service_role;

COMMENT ON FUNCTION public.is_platform_moderator() IS
    'True when JWT app_metadata.role is admin or moderator. EXECUTE: authenticated, service_role.';

-- ============================================================
-- 1. Column-protection BEFORE UPDATE triggers on creator_profiles & tickets
-- ============================================================

CREATE OR REPLACE FUNCTION public.creator_profiles_protect_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP <> 'UPDATE' THEN
        RETURN NEW;
    END IF;

    -- Service-role Edge Functions, platform admins, and DB migration roles
    -- may update privileged columns without interference.
    IF public.is_admin()
        OR COALESCE(auth.role(), '') = 'service_role'
        OR current_user IN ('postgres', 'supabase_admin', 'service_role')
    THEN
        RETURN NEW;
    END IF;

    IF NEW.user_id IS DISTINCT FROM OLD.user_id
        OR NEW.tier IS DISTINCT FROM OLD.tier
        OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
        OR NEW.total_earnings_cents IS DISTINCT FROM OLD.total_earnings_cents
        OR NEW.payout_account_id IS DISTINCT FROM OLD.payout_account_id
    THEN
        RAISE EXCEPTION 'cannot modify protected creator_profiles columns'
            USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.creator_profiles_protect_privileged_columns() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.creator_profiles_protect_privileged_columns() TO service_role;

DROP TRIGGER IF EXISTS creator_profiles_protect_privileged_columns ON public.creator_profiles;
CREATE TRIGGER creator_profiles_protect_privileged_columns
    BEFORE UPDATE ON public.creator_profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.creator_profiles_protect_privileged_columns();

COMMENT ON FUNCTION public.creator_profiles_protect_privileged_columns() IS
    'Blocks non-service, non-admin updates to tier, verified_at, total_earnings_cents, payout_account_id, and user_id on creator_profiles. Safe fields like bio and niche remain editable.';

CREATE OR REPLACE FUNCTION public.tickets_protect_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP <> 'UPDATE' THEN
        RETURN NEW;
    END IF;

    -- Service-role Edge Functions, Stripe webhooks, platform admins, and DB
    -- migration roles may update ticket financial and lifecycle columns.
    IF public.is_admin()
        OR COALESCE(auth.role(), '') = 'service_role'
        OR current_user IN ('postgres', 'supabase_admin', 'service_role')
    THEN
        RETURN NEW;
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status
        OR NEW.price_cents IS DISTINCT FROM OLD.price_cents
        OR NEW.stripe_payment_intent IS DISTINCT FROM OLD.stripe_payment_intent
        OR NEW.paid_at IS DISTINCT FROM OLD.paid_at
        OR NEW.refunded_at IS DISTINCT FROM OLD.refunded_at
    THEN
        RAISE EXCEPTION 'cannot modify protected tickets columns'
            USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tickets_protect_privileged_columns() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tickets_protect_privileged_columns() TO service_role;

DROP TRIGGER IF EXISTS tickets_protect_privileged_columns ON public.tickets;
CREATE TRIGGER tickets_protect_privileged_columns
    BEFORE UPDATE ON public.tickets
    FOR EACH ROW
    EXECUTE FUNCTION public.tickets_protect_privileged_columns();

COMMENT ON FUNCTION public.tickets_protect_privileged_columns() IS
    'Blocks non-service, non-admin updates to status, price_cents, stripe_payment_intent, paid_at, and refunded_at on tickets.';

-- ============================================================
-- 2. Reconcile venue_staff.role enum to ('owner', 'admin', 'manager', 'door')
-- ============================================================

DO $$
DECLARE
    constraint_name text;
BEGIN
    -- Drop any existing CHECK constraint on public.venue_staff.role
    FOR constraint_name IN
        SELECT con.conname
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
        WHERE nsp.nspname = 'public'
          AND rel.relname = 'venue_staff'
          AND con.contype = 'c'
          AND pg_get_constraintdef(con.oid) ILIKE '%role%'
    LOOP
        EXECUTE format('ALTER TABLE public.venue_staff DROP CONSTRAINT IF EXISTS %I', constraint_name);
    END LOOP;
END $$;

UPDATE public.venue_staff
SET role = 'door'
WHERE role = 'staff';

ALTER TABLE public.venue_staff
    ALTER COLUMN role SET DEFAULT 'door';

ALTER TABLE public.venue_staff
    ADD CONSTRAINT venue_staff_role_check
    CHECK (role IN ('owner', 'admin', 'manager', 'door'));

DROP POLICY IF EXISTS "venue_staff_admin_write" ON public.venue_staff;
CREATE POLICY "venue_staff_admin_write"
    ON public.venue_staff
    FOR ALL
    TO authenticated
    USING (public.caller_venue_staff_role(venue_id) IN ('owner', 'admin'))
    WITH CHECK (public.caller_venue_staff_role(venue_id) IN ('owner', 'admin'));

-- ============================================================
-- 3. Remove global venue_staff JWT bypass from tickets_scan_update_staff
-- ============================================================

DROP POLICY IF EXISTS "tickets_scan_update_staff" ON public.tickets;
CREATE POLICY "tickets_scan_update_staff"
    ON public.tickets
    FOR UPDATE
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.venue_staff s
            WHERE s.venue_id = tickets.venue_id
              AND s.user_id = (SELECT auth.uid())
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.venue_staff s
            WHERE s.venue_id = tickets.venue_id
              AND s.user_id = (SELECT auth.uid())
        )
    );

-- ============================================================
-- 4. Add reviewed_by to venue_claims & pulse_reports + harden report triage RLS
-- ============================================================

ALTER TABLE public.venue_claims
    ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_venue_claims_reviewed_by
    ON public.venue_claims (reviewed_by);

DROP POLICY IF EXISTS "venue_claims_select_own_or_admin" ON public.venue_claims;
CREATE POLICY "venue_claims_select_own_or_admin"
    ON public.venue_claims FOR SELECT
    USING (auth.uid() = user_id OR public.is_platform_moderator());

DROP POLICY IF EXISTS "venue_claims_admin_all" ON public.venue_claims;
CREATE POLICY "venue_claims_admin_all"
    ON public.venue_claims FOR ALL
    USING (public.is_platform_moderator())
    WITH CHECK (public.is_platform_moderator());

ALTER TABLE public.pulse_reports
    ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_pulse_reports_reviewed_by
    ON public.pulse_reports (reviewed_by);

DROP POLICY IF EXISTS "pulse_reports_admin_all" ON public.pulse_reports;
CREATE POLICY "pulse_reports_admin_all"
    ON public.pulse_reports FOR ALL
    USING (public.is_platform_moderator())
    WITH CHECK (public.is_platform_moderator());

DROP POLICY IF EXISTS "pulse_reports_owner_select" ON public.pulse_reports;
CREATE POLICY "pulse_reports_owner_select"
    ON public.pulse_reports FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1
            FROM public.pulses p
            WHERE p.id = pulse_id
              AND (
                  EXISTS (
                      SELECT 1 FROM public.venue_claims c
                      WHERE c.venue_id = p.venue_id
                        AND c.user_id = (SELECT auth.uid())
                        AND c.status = 'verified'
                  )
                  OR EXISTS (
                      SELECT 1 FROM public.venue_staff s
                      WHERE s.venue_id = p.venue_id
                        AND s.user_id = (SELECT auth.uid())
                        AND s.role IN ('owner', 'admin', 'manager')
                  )
              )
        )
    );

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
                        AND s.role IN ('owner', 'admin', 'manager')
                  )
              )
        )
    )
    WITH CHECK (
        status = 'dismissed'
        AND EXISTS (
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
                        AND s.role IN ('owner', 'admin', 'manager')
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
    -- Platform admins/moderators, service role, and DB migration roles may update any column.
    -- Venue owners/managers may change status (to dismissed), reviewed_at, reviewed_by (self), and resolution_note only.
    IF public.is_platform_moderator()
        OR COALESCE(auth.role(), '') = 'service_role'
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
    IF NEW.reviewed_by IS NOT NULL AND NEW.reviewed_by IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'reviewed_by must match the authenticated caller'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.pulse_reports_preserve_identity() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pulse_reports_preserve_identity() TO service_role;

-- ============================================================
-- 5. Append-only partner_audit_log table
-- ============================================================

CREATE TABLE IF NOT EXISTS public.partner_audit_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    venue_id UUID REFERENCES public.venues(id) ON DELETE SET NULL,
    before_state JSONB,
    after_state JSONB,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT TIMEZONE('utc'::text, NOW())
);

CREATE INDEX IF NOT EXISTS idx_partner_audit_log_actor_id
    ON public.partner_audit_log (actor_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_partner_audit_log_venue_id
    ON public.partner_audit_log (venue_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_partner_audit_log_target
    ON public.partner_audit_log (target_type, target_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_partner_audit_log_action_created
    ON public.partner_audit_log (action, created_at DESC);

ALTER TABLE public.partner_audit_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.partner_audit_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.partner_audit_log TO authenticated;
GRANT ALL ON TABLE public.partner_audit_log TO service_role;

DROP POLICY IF EXISTS "partner_audit_log_admin_read" ON public.partner_audit_log;
CREATE POLICY "partner_audit_log_admin_read"
    ON public.partner_audit_log
    FOR SELECT
    TO authenticated
    USING (public.is_admin());

-- Defense-in-depth immutability trigger: block UPDATE and DELETE for all non-service roles.
CREATE OR REPLACE FUNCTION public.partner_audit_log_prevent_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF COALESCE(auth.role(), '') = 'service_role'
        OR current_user IN ('postgres', 'supabase_admin', 'service_role')
    THEN
        IF TG_OP = 'DELETE' THEN
            RETURN OLD;
        END IF;
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'partner_audit_log is append-only; UPDATE and DELETE are forbidden'
        USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION public.partner_audit_log_prevent_mutation() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.partner_audit_log_prevent_mutation() TO service_role;

DROP TRIGGER IF EXISTS partner_audit_log_immutable ON public.partner_audit_log;
CREATE TRIGGER partner_audit_log_immutable
    BEFORE UPDATE OR DELETE ON public.partner_audit_log
    FOR EACH ROW
    EXECUTE FUNCTION public.partner_audit_log_prevent_mutation();

COMMENT ON TABLE public.partner_audit_log IS
    'Append-only operational audit trail for partner, payout, ticketing, reservation, and moderation mutations. Written by server-side service role; UPDATE and DELETE blocked for all non-service roles.';
