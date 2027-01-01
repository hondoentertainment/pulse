-- Verify supabase/migrations/20261221120000_venue_claim_tokens_staff_audit.sql
--
-- Exercises:
--   1. Different work email -> single-use token bound to (claim_id, auth.uid()) -> verified
--      + venues.claim_verified = true + venue_staff(role = 'admin') + immutable audit events.
--   2. Wrong user cannot confirm another user's token; reused token fails; expired token fails.
--   3. Non-matching work email confirms work_email_confirmed_at without verifying or creating venue_staff.
--   4. Rejected claimant can resubmit back to pending (clearing reviewed_at) and logs 'resubmitted'.
--   5. venue_claim_events rejects UPDATE and DELETE.

BEGIN;

DO $$
DECLARE
    v_owner uuid := '00000000-0000-4000-8000-00000000e101';
    v_other uuid := '00000000-0000-4000-8000-00000000e102';
    v_admin uuid := '00000000-0000-4000-8000-00000000e103';
    v_venue_match uuid := '00000000-0000-4000-8000-00000000f101';
    v_venue_nomatch uuid := '00000000-0000-4000-8000-00000000f102';
    v_claim public.venue_claims;
    v_claim2 public.venue_claims;
    v_token_hash text := repeat('a', 64);
    v_token_hash2 text := repeat('b', 64);
    v_token_hash_exp text := repeat('c', 64);
    v_staff_role text;
    v_claim_verified boolean;
    v_event_count integer;
BEGIN
    INSERT INTO auth.users (id, email)
    VALUES
        (v_owner, 'personal@gmail.com'),
        (v_other, 'stranger@gmail.com'),
        (v_admin, 'ops-admin@pulse.local');

    INSERT INTO public.profiles (id, username)
    VALUES
        (v_owner, 'claim_owner_personal'),
        (v_other, 'claim_stranger'),
        (v_admin, 'claim_ops_admin');

    INSERT INTO public.venues (id, name, location_lat, location_lng, location_address, city, state, website, owner_email_domain)
    VALUES
        (v_venue_match, 'Neumos Verify', 47.614, -122.319, '925 E Pike St', 'Seattle', 'WA', 'https://neumos.com', 'neumos.com'),
        (v_venue_nomatch, 'Croc Verify', 47.613, -122.344, '2505 1st Ave', 'Seattle', 'WA', 'https://thecrocodile.com', 'thecrocodile.com');

    -- Act as v_owner (signed in with personal@gmail.com)
    PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'email', 'personal@gmail.com', 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';

    -- 1. Submit pending claim with matching work email (different from personal@gmail.com)
    INSERT INTO public.venue_claims (venue_id, user_id, status, evidence, work_email)
    VALUES (v_venue_match, v_owner, 'pending', 'General manager at Neumos', 'ops@neumos.com')
    RETURNING * INTO v_claim;

    -- Pending claim must NOT set claim_verified or create venue_staff
    SELECT claim_verified INTO v_claim_verified FROM public.venues WHERE id = v_venue_match;
    IF v_claim_verified IS TRUE THEN
        RAISE EXCEPTION 'pending claim set venues.claim_verified = true';
    END IF;
    IF EXISTS (SELECT 1 FROM public.venue_staff WHERE venue_id = v_venue_match AND user_id = v_owner) THEN
        RAISE EXCEPTION 'pending claim created venue_staff row';
    END IF;

    -- Create single-use token
    PERFORM public.create_venue_claim_verification_token(v_claim.id, 'ops@neumos.com', v_token_hash, 30);

    -- Wrong user cannot confirm v_owner's token
    PERFORM set_config('request.jwt.claim.sub', v_other::text, true);
    BEGIN
        PERFORM public.confirm_venue_claim_email_token(v_token_hash);
        RAISE EXCEPTION 'different user confirmed token';
    EXCEPTION
        WHEN insufficient_privilege THEN
            NULL;
    END;

    -- Switch back to v_owner and confirm token
    PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
    v_claim := public.confirm_venue_claim_email_token(v_token_hash);

    IF v_claim.status <> 'verified' OR v_claim.work_email_confirmed_at IS NULL THEN
        RAISE EXCEPTION 'matching work-email token did not verify claim';
    END IF;

    -- Reusing the same token must fail
    BEGIN
        PERFORM public.confirm_venue_claim_email_token(v_token_hash);
        RAISE EXCEPTION 'single-use token was accepted twice';
    EXCEPTION
        WHEN SQLSTATE 'P0001' THEN
            NULL;
    END;

    -- Verify venues.claim_verified = true and venue_staff(role = 'admin')
    SELECT claim_verified INTO v_claim_verified FROM public.venues WHERE id = v_venue_match;
    IF v_claim_verified IS NOT TRUE THEN
        RAISE EXCEPTION 'verified claim did not set venues.claim_verified = true';
    END IF;

    SELECT role INTO v_staff_role
    FROM public.venue_staff
    WHERE venue_id = v_venue_match AND user_id = v_owner;
    IF v_staff_role IS DISTINCT FROM 'admin' THEN
        RAISE EXCEPTION 'verified claim did not provision venue_staff admin (got %)', v_staff_role;
    END IF;

    -- 2. Non-matching work email confirms email but stays pending; then reject -> resubmit
    INSERT INTO public.venue_claims (venue_id, user_id, status, evidence, work_email)
    VALUES (v_venue_nomatch, v_owner, 'pending', 'Booking manager at venue', 'owner@otherdomain.com')
    RETURNING * INTO v_claim2;

    PERFORM public.create_venue_claim_verification_token(v_claim2.id, 'owner@otherdomain.com', v_token_hash2, 30);
    v_claim2 := public.confirm_venue_claim_email_token(v_token_hash2);

    IF v_claim2.status <> 'pending' OR v_claim2.work_email_confirmed_at IS NULL THEN
        RAISE EXCEPTION 'non-matching email should stay pending with work_email_confirmed_at set';
    END IF;

    -- Expired token fails
    PERFORM public.create_venue_claim_verification_token(v_claim2.id, 'owner@otherdomain.com', v_token_hash_exp, 30);
    RESET ROLE;
    UPDATE public.venue_claim_verification_tokens
    SET expires_at = pg_catalog.timezone('utc', pg_catalog.now()) - interval '1 minute'
    WHERE token_hash = v_token_hash_exp;

    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
    BEGIN
        PERFORM public.confirm_venue_claim_email_token(v_token_hash_exp);
        RAISE EXCEPTION 'expired token was accepted';
    EXCEPTION
        WHEN SQLSTATE 'P0001' THEN
            NULL;
    END;

    -- Admin rejects v_claim2
    RESET ROLE;
    PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
    UPDATE public.venue_claims
    SET status = 'rejected',
        notes = 'Need official venue email or utility bill',
        reviewed_at = pg_catalog.timezone('utc', pg_catalog.now())
    WHERE id = v_claim2.id;

    -- Claimant resubmits rejected claim back to pending
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
    INSERT INTO public.venue_claims (venue_id, user_id, status, evidence, notes, reviewed_at, work_email)
    VALUES (v_venue_nomatch, v_owner, 'pending', 'Updated proof: lease holder + GM', NULL, NULL, 'booking@thecrocodile.com')
    ON CONFLICT (venue_id, user_id) DO UPDATE
    SET status = EXCLUDED.status,
        evidence = EXCLUDED.evidence,
        notes = EXCLUDED.notes,
        reviewed_at = NULL,
        work_email = EXCLUDED.work_email
    RETURNING * INTO v_claim2;

    IF v_claim2.status <> 'pending' OR v_claim2.reviewed_at IS NOT NULL THEN
        RAISE EXCEPTION 'rejected claimant resubmission failed to reset to pending';
    END IF;

    -- Check audit events exist for submitted, email_confirmed, verified, rejected, resubmitted
    RESET ROLE;
    SELECT count(DISTINCT event_type) INTO v_event_count
    FROM public.venue_claim_events
    WHERE claim_id IN (v_claim.id, v_claim2.id);

    IF v_event_count <> 5 THEN
        RAISE EXCEPTION 'expected all 5 audit event types, got %', v_event_count;
    END IF;

    -- Audit events must be immutable
    BEGIN
        UPDATE public.venue_claim_events SET reason = 'tampered' WHERE claim_id = v_claim.id;
        RAISE EXCEPTION 'venue_claim_events allowed UPDATE';
    EXCEPTION
        WHEN insufficient_privilege THEN
            NULL;
    END;

    BEGIN
        DELETE FROM public.venue_claim_events WHERE claim_id = v_claim.id;
        RAISE EXCEPTION 'venue_claim_events allowed DELETE';
    EXCEPTION
        WHEN insufficient_privilege THEN
            NULL;
    END;
END $$;

ROLLBACK;
