-- Migration: Restrict direct client INSERT/UPDATE access to safety_sessions
-- and protect safety_sessions.contacts_snapshot from client tampering.
--
-- All safety_sessions writes go through server-side Edge Functions
-- (/api/safety/session/{start,ping,end,trigger} and /api/safety/cron/check-expired)
-- using the service_role client, which bypasses RLS. Authenticated clients only
-- read their own sessions via SELECT.

DROP POLICY IF EXISTS "Owner inserts their sessions" ON public.safety_sessions;
DROP POLICY IF EXISTS "Owner updates their sessions" ON public.safety_sessions;

-- Defense-in-depth trigger: even if an INSERT or UPDATE policy is added in the
-- future, prevent non-service_role clients from writing or modifying
-- contacts_snapshot directly.
CREATE OR REPLACE FUNCTION public.safety_sessions_protect_contacts_snapshot()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF coalesce(auth.role(), '') = 'service_role'
        OR current_user IN ('postgres', 'supabase_admin', 'service_role')
    THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' AND NEW.contacts_snapshot IS DISTINCT FROM '[]'::jsonb THEN
        RAISE EXCEPTION 'contacts_snapshot can only be written by the server'
            USING ERRCODE = '42501';
    END IF;

    IF TG_OP = 'UPDATE' AND NEW.contacts_snapshot IS DISTINCT FROM OLD.contacts_snapshot THEN
        RAISE EXCEPTION 'contacts_snapshot can only be modified by the server'
            USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.safety_sessions_protect_contacts_snapshot() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.safety_sessions_protect_contacts_snapshot() TO service_role;

DROP TRIGGER IF EXISTS safety_sessions_protect_contacts_snapshot ON public.safety_sessions;
CREATE TRIGGER safety_sessions_protect_contacts_snapshot
    BEFORE INSERT OR UPDATE ON public.safety_sessions
    FOR EACH ROW
    EXECUTE FUNCTION public.safety_sessions_protect_contacts_snapshot();

COMMENT ON FUNCTION public.safety_sessions_protect_contacts_snapshot() IS
    'Blocks non-service_role writes to safety_sessions.contacts_snapshot. Not an app RPC.';
