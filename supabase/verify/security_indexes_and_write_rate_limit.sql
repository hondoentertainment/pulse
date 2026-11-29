-- Verify supabase/migrations/20261129120000_security_indexes_and_write_rate_limit.sql
--
-- Catalog checks are read-only. The probe at the bottom inserts fixture
-- rows, checks events INSERT and pulse_reports owner updates, and rolls
-- back. Run the file as one script (ON_ERROR_STOP) so a failed probe
-- aborts before commit. Local CI uses supabase/ci/local-bootstrap.sql,
-- whose auth.uid() reads request.jwt.claim.sub. Hosted auth.uid() reads
-- the same setting, so the probe works in the SQL editor too.
--
-- events has no owner column. INSERT is limited to verified claimants,
-- venue_staff for that venue, and admins.
--
-- Does not ALTER ROLE anon, authenticated, service_role, or authenticator.

DO $$
DECLARE
    unindexed_count integer;
    events_check text;
    owner_check text;
    duplicate_groups integer;
    empty_search_path boolean;
    definer boolean;
    anon_exec boolean;
    auth_exec boolean;
    public_exec boolean;
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'events'
          AND policyname = 'Authenticated users can insert events.'
    ) THEN
        RAISE EXCEPTION 'open events insert policy still exists';
    END IF;

    SELECT pg_get_expr(polwithcheck, polrelid)
    INTO events_check
    FROM pg_policy
    WHERE polrelid = 'public.events'::regclass
      AND polname = 'events_insert_venue_staff';

    IF events_check IS NULL
        OR events_check = 'true'
        OR position('venue_staff' IN events_check) = 0
        OR position('venue_claims' IN events_check) = 0
    THEN
        RAISE EXCEPTION 'events insert check is not scoped to the caller venue: %', events_check;
    END IF;

    SELECT pg_get_expr(polwithcheck, polrelid)
    INTO owner_check
    FROM pg_policy
    WHERE polrelid = 'public.pulse_reports'::regclass
      AND polname = 'pulse_reports_owner_update';

    IF owner_check IS NULL
        OR btrim(owner_check) = 'true'
        OR position('venue_staff' IN owner_check) = 0
    THEN
        RAISE EXCEPTION 'pulse_reports owner WITH CHECK is not a real owner check: %', owner_check;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger
        WHERE tgname = 'pulse_reports_preserve_identity'
          AND tgrelid = 'public.pulse_reports'::regclass
          AND NOT tgisinternal
    ) THEN
        RAISE EXCEPTION 'pulse_reports identity trigger missing';
    END IF;

    WITH foreign_keys AS (
        SELECT
            ct.conrelid AS table_oid,
            ct.conkey AS col_attnums
        FROM pg_constraint ct
        JOIN pg_class cl ON ct.conrelid = cl.oid
        JOIN pg_namespace ns ON cl.relnamespace = ns.oid
        LEFT JOIN pg_depend d
            ON d.objid = cl.oid
           AND d.deptype = 'e'
           AND d.classid = 'pg_catalog.pg_class'::regclass
        WHERE ct.contype = 'f'
          AND d.objid IS NULL
          AND ns.nspname = 'public'
    ),
    index_ AS (
        SELECT
            indrelid AS table_oid,
            string_to_array(indkey::text, ' ')::smallint[] AS col_attnums
        FROM pg_index
        WHERE indisvalid
    )
    SELECT count(*)
    INTO unindexed_count
    FROM foreign_keys fk
    WHERE NOT EXISTS (
        SELECT 1
        FROM index_ idx
        WHERE idx.table_oid = fk.table_oid
          AND fk.col_attnums = idx.col_attnums[1:array_length(fk.col_attnums, 1)]
    );

    IF unindexed_count <> 0 THEN
        RAISE EXCEPTION 'unindexed public foreign keys remain: %', unindexed_count;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_referral_codes_code')
        OR EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_venue_staff_user')
        OR EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_venues_pulse_score_desc')
    THEN
        RAISE EXCEPTION 'duplicate index was not dropped';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'referral_codes_pkey')
        OR NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_venue_staff_user_id')
        OR NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_venues_pulse_score')
    THEN
        RAISE EXCEPTION 'constraint or original index is missing';
    END IF;

    SELECT count(*)
    INTO duplicate_groups
    FROM (
        SELECT 1
        FROM pg_indexes pi
        JOIN pg_class c ON pi.tablename = c.relname
        JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = pi.schemaname
        WHERE n.nspname = 'public'
          AND c.relkind = 'r'
        GROUP BY c.relname, replace(pi.indexdef, pi.indexname, '')
        HAVING count(*) > 1
    ) dupes;

    -- pulses (venue_id, created_at DESC) is still duplicated by
    -- idx_pulses_venue_created and idx_pulses_venue_created_at_desc.
    -- This change drops the three named pairs only.
    IF duplicate_groups <> 1 THEN
        RAISE EXCEPTION 'expected one remaining duplicate index pair, found %', duplicate_groups;
    END IF;

    SELECT
        p.prosecdef,
        EXISTS (
            SELECT 1
            FROM unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS cfg
            WHERE split_part(cfg, '=', 1) = 'search_path'
              AND btrim(split_part(cfg, '=', 2), '"') = ''
        ),
        has_function_privilege('anon', p.oid, 'EXECUTE'),
        has_function_privilege('authenticated', p.oid, 'EXECUTE'),
        COALESCE((
            SELECT bool_or(acl.privilege_type = 'EXECUTE' AND acl.grantee = 0)
            FROM aclexplode(p.proacl) AS acl
        ), p.proacl IS NULL)
    INTO definer, empty_search_path, anon_exec, auth_exec, public_exec
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'assert_api_rate_limit'
      AND pg_get_function_identity_arguments(p.oid) = 'p_bucket text';

    IF to_regprocedure('public.assert_api_rate_limit(text, integer, integer)') IS NOT NULL THEN
        RAISE EXCEPTION 'parameterized assert_api_rate_limit overload is still present';
    END IF;

    IF definer IS NOT TRUE OR empty_search_path IS NOT TRUE THEN
        RAISE EXCEPTION 'assert_api_rate_limit must be security definer with empty search_path';
    END IF;
    IF anon_exec OR public_exec OR NOT auth_exec THEN
        RAISE EXCEPTION 'assert_api_rate_limit execute grants are wrong (anon %, public %, authenticated %)',
            anon_exec, public_exec, auth_exec;
    END IF;

    IF has_table_privilege('anon', 'public.api_write_rate_limits', 'SELECT')
        OR has_table_privilege('authenticated', 'public.api_write_rate_limits', 'INSERT')
    THEN
        RAISE EXCEPTION 'api_write_rate_limits is reachable by API roles';
    END IF;
END $$;

BEGIN;

DO $$
DECLARE
    v_owner uuid := '00000000-0000-4000-8000-00000000a101';
    v_stranger uuid := '00000000-0000-4000-8000-00000000a102';
    v_reporter uuid := '00000000-0000-4000-8000-00000000a103';
    v_venue uuid := '00000000-0000-4000-8000-00000000b101';
    v_pulse uuid := '00000000-0000-4000-8000-00000000c101';
    v_other_pulse uuid := '00000000-0000-4000-8000-00000000c102';
    v_report uuid := '00000000-0000-4000-8000-00000000d101';
    v_event uuid;
BEGIN
    INSERT INTO auth.users (id, email)
    VALUES
        (v_owner, 'owner-verify@example.com'),
        (v_stranger, 'stranger-verify@example.com'),
        (v_reporter, 'reporter-verify@example.com');

    INSERT INTO public.profiles (id, username)
    VALUES
        (v_owner, 'verify_owner'),
        (v_stranger, 'verify_stranger'),
        (v_reporter, 'verify_reporter');

    INSERT INTO public.venues (id, name, location_lat, location_lng, location_address, city, state)
    VALUES (
        v_venue,
        'Verify Hall',
        47.6,
        -122.3,
        '1 Verify St',
        'Testville',
        'ZZ'
    );

    INSERT INTO public.pulses (id, user_id, venue_id, energy_rating, expires_at)
    VALUES
        (v_pulse, v_reporter, v_venue, 'chill', pg_catalog.now() + interval '1 hour'),
        (v_other_pulse, v_owner, v_venue, 'buzzing', pg_catalog.now() + interval '1 hour');

    INSERT INTO public.pulse_reports (id, reporter_id, pulse_id, reason)
    VALUES (v_report, v_reporter, v_pulse, 'spam');

    INSERT INTO public.venue_staff (venue_id, user_id, role)
    VALUES (v_venue, v_owner, 'staff');

    PERFORM set_config('request.jwt.claim.sub', v_stranger::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';

    BEGIN
        INSERT INTO public.events (venue_id, title, date)
        VALUES (v_venue, 'Stranger night', CURRENT_DATE);
        RAISE EXCEPTION 'stranger inserted an event';
    EXCEPTION
        WHEN insufficient_privilege THEN
            NULL;
    END;

    PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
    INSERT INTO public.events (venue_id, title, date)
    VALUES (v_venue, 'Staff night', CURRENT_DATE)
    RETURNING id INTO v_event;

    IF v_event IS NULL THEN
        RAISE EXCEPTION 'venue staff could not insert an event';
    END IF;

    UPDATE public.pulse_reports
    SET status = 'dismissed',
        reviewed_at = pg_catalog.now(),
        resolution_note = 'not a problem'
    WHERE id = v_report;

    IF NOT EXISTS (
        SELECT 1
        FROM public.pulse_reports
        WHERE id = v_report
          AND status = 'dismissed'
          AND resolution_note = 'not a problem'
          AND pulse_id = v_pulse
          AND reporter_id = v_reporter
    ) THEN
        RAISE EXCEPTION 'owner status update did not stick';
    END IF;

    BEGIN
        UPDATE public.pulse_reports
        SET pulse_id = v_other_pulse
        WHERE id = v_report;
        RAISE EXCEPTION 'owner changed pulse_id';
    EXCEPTION
        WHEN insufficient_privilege THEN
            NULL;
    END;

    BEGIN
        UPDATE public.pulse_reports
        SET reporter_id = v_stranger
        WHERE id = v_report;
        RAISE EXCEPTION 'owner changed reporter_id';
    EXCEPTION
        WHEN insufficient_privilege THEN
            NULL;
    END;

    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    -- pulse_report is 3 per 3600s in the server registry. Callers cannot pick another window.
    IF public.assert_api_rate_limit('pulse_report') <> 2 THEN
        RAISE EXCEPTION 'first rate-limit hit should leave 2';
    END IF;
    IF public.assert_api_rate_limit('pulse_report') <> 1 THEN
        RAISE EXCEPTION 'second rate-limit hit should leave 1';
    END IF;
    IF public.assert_api_rate_limit('pulse_report') <> 0 THEN
        RAISE EXCEPTION 'third rate-limit hit should leave 0';
    END IF;
    BEGIN
        PERFORM public.assert_api_rate_limit('pulse_report');
        -- Not P0001: that is the limiter's own SQLSTATE, and this handler catches it.
        RAISE EXCEPTION 'fourth rate-limit hit was allowed'
            USING ERRCODE = 'P0002';
    EXCEPTION
        WHEN SQLSTATE 'P0001' THEN
            NULL;
    END;

    BEGIN
        PERFORM public.assert_api_rate_limit('not_a_bucket');
        RAISE EXCEPTION 'unknown bucket was allowed'
            USING ERRCODE = 'P0002';
    EXCEPTION
        WHEN SQLSTATE '22023' THEN
            NULL;
    END;

    RESET ROLE;
END $$;

ROLLBACK;
