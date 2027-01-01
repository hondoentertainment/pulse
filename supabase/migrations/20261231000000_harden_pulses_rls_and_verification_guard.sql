-- Harden pulses RLS and block client spoofing of server-computed fields.
--
-- Authenticated clients must not be able to forge `location_verified = true`,
-- arbitrary `credibility_weight` values, or `is_pioneer = true` via direct
-- PostgREST inserts or updates. Verified pulses are persisted server-side by
-- POST /api/pulses/create using `service_role`.
--
-- Author soft-deletes (`UPDATE pulses SET deleted_at = ...`) remain allowed
-- via `pulses_update_self`, while `location_verified`, `credibility_weight`,
-- `is_pioneer`, `user_id`, and `venue_id` are frozen against client edits.

-- ============================================================
-- 1. Tighten pulses_insert_self RLS policy
-- ============================================================

DROP POLICY IF EXISTS "pulses_insert_self" ON public.pulses;
CREATE POLICY "pulses_insert_self"
    ON public.pulses FOR INSERT
    TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND COALESCE(location_verified, false) = false
        AND (credibility_weight IS NULL OR credibility_weight = 1.0)
        AND COALESCE(is_pioneer, false) = false
    );

-- Preserve pulses_update_self so authors can soft-delete their own pulses
-- (`deleted_at`). Protected columns are enforced by the BEFORE UPDATE trigger.
DROP POLICY IF EXISTS "pulses_update_self" ON public.pulses;
CREATE POLICY "pulses_update_self"
    ON public.pulses FOR UPDATE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id OR (SELECT public.is_admin()))
    WITH CHECK ((SELECT auth.uid()) = user_id OR (SELECT public.is_admin()));

-- ============================================================
-- 2. BEFORE INSERT OR UPDATE guard trigger on public.pulses
-- ============================================================

CREATE OR REPLACE FUNCTION public.pulses_guard_server_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    -- Admins, service_role (POST /api/pulses/create), and migration roles
    -- may write server-computed verification and credibility fields.
    IF public.is_admin()
        OR coalesce(auth.role(), '') = 'service_role'
        OR current_user IN ('postgres', 'supabase_admin', 'service_role')
    THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.location_verified IS DISTINCT FROM false THEN
            RAISE EXCEPTION 'location_verified must be computed by the server'
                USING ERRCODE = '42501';
        END IF;
        IF NEW.credibility_weight IS DISTINCT FROM 1.0 THEN
            RAISE EXCEPTION 'credibility_weight must be computed by the server'
                USING ERRCODE = '42501';
        END IF;
        IF NEW.is_pioneer IS DISTINCT FROM false THEN
            RAISE EXCEPTION 'is_pioneer must be computed by the server'
                USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.location_verified IS DISTINCT FROM OLD.location_verified
            OR NEW.credibility_weight IS DISTINCT FROM OLD.credibility_weight
            OR NEW.is_pioneer IS DISTINCT FROM OLD.is_pioneer
            OR NEW.user_id IS DISTINCT FROM OLD.user_id
            OR NEW.venue_id IS DISTINCT FROM OLD.venue_id
        THEN
            RAISE EXCEPTION 'cannot modify protected pulse fields'
                USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.pulses_guard_server_fields() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pulses_guard_server_fields() TO service_role;

DROP TRIGGER IF EXISTS pulses_guard_server_fields ON public.pulses;
CREATE TRIGGER pulses_guard_server_fields
    BEFORE INSERT OR UPDATE ON public.pulses
    FOR EACH ROW
    EXECUTE FUNCTION public.pulses_guard_server_fields();

COMMENT ON FUNCTION public.pulses_guard_server_fields() IS
    'Prevents authenticated clients from spoofing location_verified, credibility_weight, or is_pioneer on INSERT, and freezes location_verified, credibility_weight, is_pioneer, user_id, and venue_id on UPDATE while allowing author soft-deletes. Not an app RPC.';
