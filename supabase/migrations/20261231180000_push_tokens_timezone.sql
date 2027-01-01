-- Additive migration: store subscriber IANA timezone on push_tokens
-- so server Web Push senders evaluate quiet hours in each subscriber's local time.
-- Preserves existing owner-only RLS policies on public.push_tokens.

ALTER TABLE public.push_tokens
  ADD COLUMN IF NOT EXISTS timezone TEXT;

COMMENT ON COLUMN public.push_tokens.timezone IS
  'Browser IANA timezone (e.g. America/New_York) used to evaluate quiet hours locally. Null falls back to America/Los_Angeles.';
