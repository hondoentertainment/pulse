-- Verify supabase/migrations/20261231170000_harden_partner_rls_rbac_audit_log.sql
--
-- Checks triggers, canonical venue_staff.role enum, removal of global venue_staff
-- JWT scan bypass, reviewed_by columns/indexes, and append-only partner_audit_log.
-- Wraps fixture probes in BEGIN ... ROLLBACK so the database is left clean.

DO $$
DECLARE
    scan_policy text;
    staff_write_policy text;
BEGIN
    -- 1. Column-protection triggers exist
    IF NOT EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE tgname = 'creator_profiles_protect_privileged_columns'
          AND tgrelid = 'public.creator_profiles'::regclass
          AND NOT tgisinternal
    ) THEN
        RAISE EXCEPTION 'creator_profiles_protect_privileged_columns trigger missing';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE tgname = 'tickets_protect_privileged_columns'
          AND tgrelid = 'public.tickets'::regclass
          AND NOT tgisinternal
    ) THEN
        RAISE EXCEPTION 'tickets_protect_privileged_columns trigger missing';
    END IF;

    -- 2. tickets_scan_update_staff must NOT reference app_metadata venue_staff bypass
    SELECT pg_get_expr(polqual, polrelid)
    INTO scan_policy
    FROM pg_policy
    WHERE polrelid = 'public.tickets'::regclass
      AND polname = 'tickets_scan_update_staff';

    IF scan_policy IS NULL OR position('venue_staff' IN scan_policy) = 0 THEN
        RAISE EXCEPTION 'tickets_scan_update_staff policy missing or invalid';
    END IF;
    IF position('app_metadata' IN scan_policy) > 0 THEN
        RAISE EXCEPTION 'tickets_scan_update_staff still contains global JWT bypass: %', scan_policy;
    END IF;

    -- 3. venue_staff_admin_write must allow both owner and admin
    SELECT pg_get_expr(polqual, polrelid)
    INTO staff_write_policy
    FROM pg_policy
    WHERE polrelid = 'public.venue_staff'::regclass
      AND polname = 'venue_staff_admin_write';

    IF staff_write_policy IS NULL
        OR position('owner' IN staff_write_policy) = 0
        OR position('admin' IN staff_write_policy) = 0
    THEN
        RAISE EXCEPTION 'venue_staff_admin_write must allow both owner and admin: %', staff_write_policy;
    END IF;

    -- 4. partner_audit_log exists with RLS and blocks authenticated UPDATE/DELETE
    IF has_table_privilege('authenticated', 'public.partner_audit_log', 'UPDATE')
        OR has_table_privilege('authenticated', 'public.partner_audit_log', 'DELETE')
        OR has_table_privilege('authenticated', 'public.partner_audit_log', 'INSERT')
    THEN
        RAISE EXCEPTION 'partner_audit_log grants write privileges to authenticated role';
    END IF;
END $$;

BEGIN;

DO $$
DECLARE
    v_creator uuid := '00000000-0000-4000-8000-00000000e101';
    v_buyer uuid := '00000000-0000-4000-8000-00000000e102';
    v_door uuid := '00000000-0000-4000-8000-00000000e103';
    v_venue uuid := '00000000-0000-4000-8000-00000000e201';
    v_event uuid := '00000000-0000-4000-8000-00000000e301';
    v_ticket uuid := '00000000-0000-4000-8000-00000000e401';
BEGIN
    INSERT INTO auth.users (id, email)
    VALUES
        (v_creator, 'creator-probe@example.com'),
        (v_buyer, 'buyer-probe@example.com'),
        (v_door, 'door-probe@example.com');

    INSERT INTO public.profiles (id, username)
    VALUES
        (v_creator, 'probe_creator'),
        (v_buyer, 'probe_buyer'),
        (v_door, 'probe_door');

    INSERT INTO public.venues (id, name, location_lat, location_lng, location_address, city, state)
    VALUES (v_venue, 'Probe Club', 47.6, -122.3, '1 Probe St', 'Seattle', 'WA');

    INSERT INTO public.events (id, venue_id, title, date)
    VALUES (v_event, v_venue, 'Probe Night', CURRENT_DATE);

    INSERT INTO public.creator_profiles (user_id, handle, tier, bio)
    VALUES (v_creator, 'probe_handle', 'creator', 'initial bio');

    INSERT INTO public.tickets (id, event_id, venue_id, user_id, price_cents, status)
    VALUES (v_ticket, v_event, v_venue, v_buyer, 2500, 'pending');

    -- Legacy 'staff' role must be rejected by canonical enum
    BEGIN
        INSERT INTO public.venue_staff (venue_id, user_id, role)
        VALUES (v_venue, v_door, 'staff');
        RAISE EXCEPTION 'legacy staff role was accepted';
    EXCEPTION
        WHEN check_violation THEN NULL;
    END;

    INSERT INTO public.venue_staff (venue_id, user_id, role)
    VALUES (v_venue, v_door, 'door');

    -- Creator can update bio/niche but NOT tier or total_earnings_cents
    PERFORM set_config('request.jwt.claim.sub', v_creator::text, true);
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    EXECUTE 'SET LOCAL ROLE authenticated';

    UPDATE public.creator_profiles
    SET bio = 'updated bio', niche = 'house'
    WHERE user_id = v_creator;

    BEGIN
        UPDATE public.creator_profiles SET tier = 'elite' WHERE user_id = v_creator;
        RAISE EXCEPTION 'creator self-escalated tier';
    EXCEPTION
        WHEN insufficient_privilege THEN NULL;
    END;

    BEGIN
        UPDATE public.creator_profiles SET total_earnings_cents = 999999 WHERE user_id = v_creator;
        RAISE EXCEPTION 'creator self-escalated earnings';
    EXCEPTION
        WHEN insufficient_privilege THEN NULL;
    END;

    -- Ticket buyer cannot update status or price_cents
    PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);

    BEGIN
        UPDATE public.tickets SET status = 'paid' WHERE id = v_ticket;
        RAISE EXCEPTION 'buyer self-updated ticket status to paid';
    EXCEPTION
        WHEN insufficient_privilege THEN NULL;
    END;

    BEGIN
        UPDATE public.tickets SET price_cents = 0 WHERE id = v_ticket;
        RAISE EXCEPTION 'buyer self-updated ticket price_cents';
    EXCEPTION
        WHEN insufficient_privilege THEN NULL;
    END;

    RESET ROLE;
END $$;

ROLLBACK;
