-- Migration: Repair ticketing schema for multi-ticket checkouts, door scans,
-- and atomic event ticket capacity updates.
--
-- Additive and idempotent: preserves all existing ticket rows.
--
-- Changes:
--   1. Drop single-column UNIQUE constraint on public.tickets(stripe_payment_intent).
--   2. Add seat_index INTEGER NOT NULL DEFAULT 0 with unique partial index on
--      (stripe_payment_intent, seat_index) WHERE stripe_payment_intent IS NOT NULL.
--   3. Expand public.tickets.status CHECK constraint to allow 'scanned'.
--   4. Add public.adjust_event_ticket_capacity(p_event_id, p_ticket_type, p_delta)
--      RPC (SECURITY DEFINER, service_role only) to decrement/restore tier
--      remaining counts atomically under a row-level lock.

-- ============================================================
-- 1. Drop single-column UNIQUE on tickets.stripe_payment_intent
-- ============================================================
ALTER TABLE public.tickets
    DROP CONSTRAINT IF EXISTS tickets_stripe_payment_intent_key;

DO $$
DECLARE
    v_conname TEXT;
BEGIN
    FOR v_conname IN
        SELECT c.conname
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'public'
          AND t.relname = 'tickets'
          AND c.contype = 'u'
          AND array_length(c.conkey, 1) = 1
          AND EXISTS (
              SELECT 1
              FROM pg_attribute a
              WHERE a.attrelid = t.oid
                AND a.attnum = c.conkey[1]
                AND a.attname = 'stripe_payment_intent'
          )
    LOOP
        EXECUTE format('ALTER TABLE public.tickets DROP CONSTRAINT IF EXISTS %I', v_conname);
    END LOOP;
END $$;

-- ============================================================
-- 2. Add seat_index + partial unique index on (stripe_payment_intent, seat_index)
-- ============================================================
ALTER TABLE public.tickets
    ADD COLUMN IF NOT EXISTS seat_index INTEGER NOT NULL DEFAULT 0 CHECK (seat_index >= 0);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_stripe_payment_intent_seat_index
    ON public.tickets (stripe_payment_intent, seat_index)
    WHERE stripe_payment_intent IS NOT NULL;

-- ============================================================
-- 3. Allow 'scanned' in tickets.status CHECK constraint
-- ============================================================
ALTER TABLE public.tickets
    DROP CONSTRAINT IF EXISTS tickets_status_check;

ALTER TABLE public.tickets
    ADD CONSTRAINT tickets_status_check
    CHECK (status IN ('pending', 'paid', 'refunded', 'transferred', 'cancelled', 'scanned'));

-- ============================================================
-- 4. Atomic capacity RPC for events.ticket_types
-- ============================================================
CREATE OR REPLACE FUNCTION public.adjust_event_ticket_capacity(
    p_event_id UUID,
    p_ticket_type TEXT,
    p_delta INTEGER
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_tiers JSONB;
    v_new_tiers JSONB := '[]'::jsonb;
    v_elem JSONB;
    v_found BOOLEAN := FALSE;
    v_current INTEGER;
    v_next INTEGER;
    v_qty INTEGER;
BEGIN
    IF p_delta = 0 THEN
        RETURN TRUE;
    END IF;

    SELECT e.ticket_types
    INTO v_tiers
    FROM public.events e
    WHERE e.id = p_event_id
      AND e.deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN FALSE;
    END IF;

    -- Events without structured tiers fall back to cover_price_cents.
    IF v_tiers IS NULL
       OR jsonb_typeof(v_tiers) <> 'array'
       OR jsonb_array_length(v_tiers) = 0
    THEN
        RETURN TRUE;
    END IF;

    FOR v_elem IN SELECT value FROM jsonb_array_elements(v_tiers) AS t(value)
    LOOP
        IF NOT v_found AND v_elem->>'name' = p_ticket_type THEN
            v_found := TRUE;
            IF v_elem ? 'remaining' AND v_elem->>'remaining' IS NOT NULL THEN
                v_current := (v_elem->>'remaining')::INTEGER;
                v_next := v_current + p_delta;
                IF p_delta < 0 AND v_next < 0 THEN
                    RETURN FALSE;
                END IF;
                IF p_delta > 0 AND v_elem ? 'qty' AND v_elem->>'qty' IS NOT NULL THEN
                    v_qty := (v_elem->>'qty')::INTEGER;
                    v_next := LEAST(v_qty, v_next);
                END IF;
                v_elem := jsonb_set(v_elem, '{remaining}', to_jsonb(v_next), TRUE);
            END IF;
        END IF;
        v_new_tiers := v_new_tiers || jsonb_build_array(v_elem);
    END LOOP;

    IF NOT v_found THEN
        RETURN FALSE;
    END IF;

    UPDATE public.events
    SET ticket_types = v_new_tiers,
        updated_at = pg_catalog.now()
    WHERE id = p_event_id;

    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.adjust_event_ticket_capacity(UUID, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_event_ticket_capacity(UUID, TEXT, INTEGER) TO service_role;
