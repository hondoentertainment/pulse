/**
 * Event data access.
 *
 * Thin wrappers over Supabase that return the ticketing-aware event shape.
 * Reads respect RLS (anon/public SELECT is allowed for published events).
 */

import { supabase } from '@/lib/supabase';
import { mapEventRow, type CatalogEvent } from '@/lib/events-tonight';

export interface TicketingTicketType {
  name: string;
  price_cents: number;
  qty: number;
  remaining: number;
}

export interface TicketingEventRow {
  id: string;
  venue_id: string;
  title: string;
  starts_at: string | null;
  ends_at: string | null;
  cover_price_cents: number;
  capacity: number | null;
  ticket_types: TicketingTicketType[];
  currency: string;
  status: 'draft' | 'published' | 'sold_out' | 'cancelled' | 'completed';
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export async function listEventsForVenue(venueId: string): Promise<TicketingEventRow[]> {
  const { data, error } = await supabase
    .from('events')
    .select(
      'id, venue_id, title, starts_at, ends_at, cover_price_cents, capacity, ticket_types, currency, status, created_at, updated_at, deleted_at'
    )
    .eq('venue_id', venueId)
    .is('deleted_at', null)
    .order('starts_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as unknown as TicketingEventRow[];
}

export async function listCatalogEvents(ids?: string[]): Promise<CatalogEvent[]> {
  const batches = ids
    ? Array.from({ length: Math.ceil(ids.length / 80) }, (_, i) => ids.slice(i * 80, i * 80 + 80))
    : [null];
  const pages = await Promise.all(
    batches.map(async batch => {
      let query = supabase
        .from('events')
        .select('id,venue_id,title,starts_at,ends_at')
        .in('status', ['published', 'sold_out'])
        .is('deleted_at', null)
        .gte('starts_at', new Date(Date.now() - 86400000).toISOString())
        .order('starts_at', { ascending: true })
        .limit(200);
      if (batch) query = query.in('venue_id', batch);
      const { data, error } = await query;
      if (error) throw error;
      return data ?? [];
    })
  );
  return pages
    .flat()
    .map(row => mapEventRow(row))
    .filter((r): r is CatalogEvent => !!r);
}

export async function getEvent(eventId: string): Promise<TicketingEventRow | null> {
  const { data, error } = await supabase
    .from('events')
    .select(
      'id, venue_id, title, starts_at, ends_at, cover_price_cents, capacity, ticket_types, currency, status, created_at, updated_at, deleted_at'
    )
    .eq('id', eventId)
    .maybeSingle();
  if (error) throw error;
  return (data as unknown as TicketingEventRow) ?? null;
}

export async function publishVenueEvent(input: {
  venueId: string;
  title: string;
  startsAt: string;
  endsAt?: string | null;
}): Promise<CatalogEvent> {
  const title = input.title.trim();
  const startsAt = input.startsAt.trim();
  if (!input.venueId || !title || !startsAt) {
    throw new Error('Add a title and start time');
  }
  const start = new Date(startsAt);
  if (!Number.isFinite(start.getTime())) {
    throw new Error('Enter a real start time');
  }
  const endsAt = input.endsAt?.trim() || null;
  const { data, error } = await supabase
    .from('events')
    .insert({
      venue_id: input.venueId,
      title,
      date: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`,
      starts_at: start.toISOString(),
      ends_at: endsAt,
      status: 'published',
    })
    .select('id,venue_id,title,starts_at,ends_at')
    .single();
  if (error || !data) {
    throw new Error(error?.message ?? 'Could not publish this event');
  }
  const mapped = mapEventRow(data);
  if (!mapped) throw new Error('Published event is missing required fields');
  return mapped;
}
