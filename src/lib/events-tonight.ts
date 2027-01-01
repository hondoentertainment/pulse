/**
 * Events tonight — overlay from the existing `events` table only.
 * Empty = honest empty + Start here catalog. Zero fake rows. Zero external APIs.
 */

import type { Venue } from './types'
import type { VenueEvent } from './events'
import { listEmptySurgingStartHere } from './empty-surging'
import { DEFAULT_MARKET_TIME_ZONE, localDateKey } from './market-timezone.js'

export const EVENTS_TONIGHT_EMPTY = 'No events in Pulse tonight.'
export const EVENTS_TONIGHT_EMPTY_BODY =
  'Venues have not listed anything for tonight yet. Here are places to start instead.'

export function eventsTonightEmptyBody(city?: string | null): string {
  const place = city?.trim()
  if (!place) return EVENTS_TONIGHT_EMPTY_BODY
  return `${place} venues have not listed anything for tonight yet. Here are places to start instead.`
}

export interface CatalogEvent {
  id: string
  venueId: string
  title: string
  startsAt: string | null
  endsAt: string | null
  date: string | null
}

export function eventIsTonight(
  event: CatalogEvent,
  now: Date = new Date(),
  timeZone: string = DEFAULT_MARKET_TIME_ZONE,
): boolean {
  const today = localDateKey(now, timeZone)
  if (event.date && event.date.slice(0, 10) === today) return true
  if (event.startsAt) {
    const start = new Date(event.startsAt)
    if (Number.isFinite(start.getTime()) && localDateKey(start, timeZone) === today) return true
  }
  return false
}

export function listEventsTonight(
  events: readonly CatalogEvent[],
  now: Date = new Date(),
  timeZone: string = DEFAULT_MARKET_TIME_ZONE,
): CatalogEvent[] {
  return events.filter((event) => eventIsTonight(event, now, timeZone))
}

export function mapEventRow(row: {
  id: string
  venue_id?: string
  venueId?: string
  title?: string | null
  starts_at?: string | null
  startsAt?: string | null
  ends_at?: string | null
  endsAt?: string | null
  date?: string | null
}): CatalogEvent | null {
  const venueId = row.venue_id ?? row.venueId
  const title = (row.title ?? '').trim()
  if (!row.id || !venueId || !title) return null
  return {
    id: row.id,
    venueId,
    title,
    startsAt: row.starts_at ?? row.startsAt ?? null,
    endsAt: row.ends_at ?? row.endsAt ?? null,
    date: typeof row.date === 'string' ? row.date : null,
  }
}

export function eventsTonightEmptyStartHere(venues: readonly Venue[]): Venue[] {
  return listEmptySurgingStartHere(venues)
}

export function catalogEventsToVenueEvents(events: readonly CatalogEvent[]): VenueEvent[] {
  return events.flatMap((event) => {
    if (!event.startsAt) return []
    const startTime = event.startsAt
    const startMs = new Date(startTime).getTime()
    if (!Number.isFinite(startMs)) return []
    const endMs = event.endsAt ? new Date(event.endsAt).getTime() : NaN
    return [{
      id: event.id,
      venueId: event.venueId,
      createdByUserId: 'catalog',
      title: event.title,
      description: '',
      category: 'other' as const,
      startTime,
      endTime: Number.isFinite(endMs) ? event.endsAt! : startTime,
      rsvps: {},
      createdAt: startTime,
    }]
  })
}
