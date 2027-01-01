-- Migration: Enable Supabase Realtime on crew_tonight and venue_headings
-- Additive only: preserves existing tables, data, and RLS policies.
-- presence is already in supabase_realtime (20260329000003_realtime.sql).
-- night_polls and night_votes remain revoked from direct client reads.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'crew_tonight'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.crew_tonight;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'venue_headings'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.venue_headings;
  END IF;
END $$;
