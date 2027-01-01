-- Verify supabase/migrations/20261231000000_harden_pulses_rls_and_verification_guard.sql
--
-- Checks catalog policy + trigger definitions, then probes INSERT and UPDATE
-- behavior as `authenticated` and `service_role` inside a rolled-back
-- transaction.

DO $$
DECLARE
    insert_check text;
BEGIN
    SELECT pg_get_expr(polwithcheck, polrelid)
    INTO insert_check
    FROM pg_policy
    WHERE polrelid = 'public.pulses'::regclass
      AND polname = 'pulses_insert_self';

    IF insert_check IS NULL
        OR position('location_verified' IN insert_check) = 0
        OR position('credibility_weight' IN insert_check) = 0
    THEN
        RAISE EXCEPTION 'pulses_insert_self does not guard location_verified and credibility_weight: %', insert_check;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger
        WHERE tgname = 'pulses_guard_server_fields'
          AND tgrelid = 'public.pulses'::regclass
          AND NOT tgisinternal
    ) THEN
        RAISE EXCEPTION 'pulses_guard_server_fields trigger missing';
    END IF;
END $$;

BEGIN;

DO $$
DECLARE
    v_user uuid := '00000000-0000-4000-8000-00000000e101';
    v_other uuid := '00000000-0000-4000-8000-00000000e102';
    v_venue uuid := '00000000-0000-4000-8000-00000000e201';
    v_venue2 uuid := '00000000-0000-4000-8000-00000000e202';
    v_pulse uuid := '00000000-0000-4000-8000-00000000e301';
    v_verified_pulse uuid := '00000000-0000-4000-8000-00000000e302';
BEGIN
    INSERT INTO auth.users (id, email)
    VALUES
        (v_user, 'pulse-guard-user@example.com'),
        (v_other, 'pulse-guard-other@example.com');

    INSERT INTO public.profiles (id, username)
    VALUES
        (v_user, 'pulse_guard_user'),
        (v_other, 'pulse_guard_other');

    INSERT INTO public.venues (id, name, location_lat, location_lng, location_address, city, state)
    VALUES
        (v_venue, 'Guard Hall', 47.6, -122.3, '1 Guard St', 'Testville', 'ZZ'),
        (v_venue2, 'Guard Hall 2', 47.61, -122.31, '2 Guard St', 'Testville', 'ZZ');

    -- Seed one pulse as postgres/service_role for update probes
    INSERT INTO public.pulses (id, user_id, venue_id, energy_rating, expires_at, location_verified, credibility_weight)
    VALUES (v_pulse, v_user, v_venue, 'buzzing', pg_catalog.now() + interval '1 hour', false, 1.0);

    -- Probe as authenticated user
    PERFORM set_config('request.jwt.claim.sub', v_user::text, true);
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    EXECUTE 'SET LOCAL ROLE authenticated';

    -- 1. Direct insert with location_verified = true must fail
    BEGIN
        INSERT INTO public.pulses (user_id, venue_id, energy_rating, expires_at, location_verified)
        VALUES (v_user, v_venue2, 'electric', pg_catalog.now() + interval '1 hour', true);
        RAISE EXCEPTION 'authenticated user forged location_verified = true on INSERT';
    EXCEPTION
        WHEN insufficient_privilege THEN
            NULL;
    END;

    -- 2. Direct insert with forged credibility_weight = 2.0 must fail
    BEGIN
        INSERT INTO public.pulses (user_id, venue_id, energy_rating, expires_at, credibility_weight)
        VALUES (v_user, v_venue2, 'electric', pg_catalog.now() + interval '1 hour', 2.0);
        RAISE EXCEPTION 'authenticated user forged credibility_weight on INSERT';
    EXCEPTION
        WHEN insufficient_privilege THEN
            NULL;
    END;

    -- 3. Direct update flipping location_verified to true must fail
    BEGIN
        UPDATE public.pulses
        SET location_verified = true
        WHERE id = v_pulse;
        RAISE EXCEPTION 'authenticated user forged location_verified = true on UPDATE';
    EXCEPTION
        WHEN insufficient_privilege THEN
            NULL;
    END;

    -- 4. Direct update changing credibility_weight must fail
    BEGIN
        UPDATE public.pulses
        SET credibility_weight = 2.0
        WHERE id = v_pulse;
        RAISE EXCEPTION 'authenticated user modified credibility_weight on UPDATE';
    EXCEPTION
        WHEN insufficient_privilege THEN
            NULL;
    END;

    -- 5. Direct update changing venue_id must fail
    BEGIN
        UPDATE public.pulses
        SET venue_id = v_venue2
        WHERE id = v_pulse;
        RAISE EXCEPTION 'authenticated user modified venue_id on UPDATE';
    EXCEPTION
        WHEN insufficient_privilege THEN
            NULL;
    END;

    -- 6. Direct update changing user_id must fail
    BEGIN
        UPDATE public.pulses
        SET user_id = v_other
        WHERE id = v_pulse;
        RAISE EXCEPTION 'authenticated user modified user_id on UPDATE';
    EXCEPTION
        WHEN insufficient_privilege THEN
            NULL;
    END;

    -- 7. Author update to a non-protected column (caption) must succeed.
    -- Note: pre-existing `pulses_select_public` requires `deleted_at IS NULL`,
    -- which PostgreSQL also enforces on the new row of an UPDATE ... WHERE,
    -- so non-admin soft-deletes are not tested here.
    UPDATE public.pulses
    SET caption = 'author edit'
    WHERE id = v_pulse;

    IF NOT EXISTS (
        SELECT 1 FROM public.pulses WHERE id = v_pulse AND caption = 'author edit'
    ) THEN
        RAISE EXCEPTION 'author update to non-protected column did not stick';
    END IF;

    RESET ROLE;

    -- 8. service_role can insert verified pulses with server-computed credibility_weight
    -- and soft-delete pulses.
    PERFORM set_config('request.jwt.claim.role', 'service_role', true);
    EXECUTE 'SET LOCAL ROLE service_role';

    INSERT INTO public.pulses (id, user_id, venue_id, energy_rating, expires_at, location_verified, credibility_weight, is_pioneer)
    VALUES (v_verified_pulse, v_user, v_venue2, 'electric', pg_catalog.now() + interval '1 hour', true, 1.4, true);

    UPDATE public.pulses
    SET deleted_at = pg_catalog.now()
    WHERE id = v_pulse;

    RESET ROLE;

    IF NOT EXISTS (
        SELECT 1 FROM public.pulses WHERE id = v_pulse AND deleted_at IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'service_role soft-delete did not stick';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.pulses
        WHERE id = v_verified_pulse
          AND location_verified = true
          AND credibility_weight = 1.4
          AND is_pioneer = true
    ) THEN
        RAISE EXCEPTION 'service_role verified pulse insert did not stick';
    END IF;
END $$;

ROLLBACK;
