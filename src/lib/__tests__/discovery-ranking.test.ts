import { describe, expect, it } from 'vitest'
import { rankCity } from '../discovery'
import type { CatalogEvent } from '../events-tonight'
import type { Pulse, Venue } from '../types'

// Fixed Friday 9:00 PM Pacific (America/Los_Angeles, PST = UTC-8).
const FRIDAY_9PM_PT = new Date('2026-12-12T05:00:00Z')
const TZ = 'America/Los_Angeles'

function makeVenue(overrides: Partial<Venue> & { id: string; name: string }): Venue {
  return {
    category: 'Lounge',
    city: 'Seattle',
    state: 'WA',
    location: { lat: 47.61, lng: -122.33, address: '100 Pike St' },
    pulseScore: 0,
    hours: { friday: '5:00 PM - 2:00 AM' },
    ...overrides,
  }
}

function makePulse(
  venueId: string,
  userId: string,
  energyRating: Pulse['energyRating'],
  ageMinutes: number,
  locationVerified: boolean,
): Pulse {
  return {
    id: `${venueId}-${userId}-${ageMinutes}`,
    venueId,
    userId,
    energyRating,
    locationVerified,
    createdAt: new Date(FRIDAY_9PM_PT.getTime() - ageMinutes * 60000).toISOString(),
    expiresAt: new Date(FRIDAY_9PM_PT.getTime() + (90 - ageMinutes) * 60000).toISOString(),
  } as Pulse
}

describe('rankCity Tonight ranking invariants', () => {
  it('ranks a 3-pulse GPS-verified electric venue ahead of a 0-pulse taste-matched bar', () => {
    const tasteBar = makeVenue({
      id: 'taste-bar',
      name: 'Alpha Favorite Bar',
      category: 'Bar',
    })
    const surgingVenue = makeVenue({
      id: 'surging-live',
      name: 'Zeta Surging Lounge',
      category: 'Lounge',
    })
    const pulses = [
      makePulse('surging-live', 'u1', 'electric', 2, true),
      makePulse('surging-live', 'u2', 'electric', 4, true),
      makePulse('surging-live', 'u3', 'electric', 6, true),
    ]

    const rows = rankCity(
      [tasteBar, surgingVenue],
      pulses,
      [],
      FRIDAY_9PM_PT,
      TZ,
      { favoriteCategories: ['bar'], preferredTimes: [] },
      [],
    )

    expect(rows[0].v.id).toBe('surging-live')
    expect(rows[0].info.confidence).toBe('High')
    expect(rows[0].info.verified).toBe(3)
    expect(rows[1].v.id).toBe('taste-bar')
    expect(rows[1].match).toBe('bar')
    expect(rows[0].rank).toBeGreaterThan(rows[1].rank)
  })

  it('ranks a High-confidence electric venue strictly ahead of a Medium-confidence electric venue at equal score', () => {
    const highVenue = makeVenue({ id: 'high-venue', name: 'Zeta High' })
    const medVenue = makeVenue({ id: 'med-venue', name: 'Alpha Medium' })
    const pulses = [
      // High confidence: 3 verified independent pulses, newest < 15m ago.
      makePulse('high-venue', 'u1', 'electric', 2, true),
      makePulse('high-venue', 'u2', 'electric', 4, true),
      makePulse('high-venue', 'u3', 'electric', 6, true),
      // Medium confidence: 2 independent pulses with >= 1 verified.
      makePulse('med-venue', 'u4', 'electric', 2, true),
      makePulse('med-venue', 'u5', 'electric', 4, false),
    ]

    const rows = rankCity(
      [medVenue, highVenue],
      pulses,
      [],
      FRIDAY_9PM_PT,
      TZ,
      { favoriteCategories: [], preferredTimes: [] },
      [],
    )

    expect(rows[0].v.id).toBe('high-venue')
    expect(rows[0].info.confidence).toBe('High')
    expect(rows[1].v.id).toBe('med-venue')
    expect(rows[1].info.confidence).toBe('Medium')
    expect(rows[0].info.score).toBe(rows[1].info.score)
    expect(rows[0].rank).toBeGreaterThan(rows[1].rank)
  })

  it('ranks a single GPS-verified buzzing venue strictly ahead of a single unverified buzzing venue at equal score', () => {
    const verifiedVenue = makeVenue({ id: 'verified-single', name: 'Zeta Verified' })
    const unverifiedVenue = makeVenue({ id: 'unverified-single', name: 'Alpha Unverified' })
    const pulses = [
      makePulse('verified-single', 'u1', 'buzzing', 5, true),
      makePulse('unverified-single', 'u2', 'buzzing', 5, false),
    ]

    const rows = rankCity(
      [unverifiedVenue, verifiedVenue],
      pulses,
      [],
      FRIDAY_9PM_PT,
      TZ,
      { favoriteCategories: [], preferredTimes: [] },
      [],
    )

    expect(rows[0].v.id).toBe('verified-single')
    expect(rows[0].info.verified).toBe(1)
    expect(rows[0].info.confidence).toBe('Low')
    expect(rows[1].v.id).toBe('unverified-single')
    expect(rows[1].info.verified).toBe(0)
    expect(rows[1].info.confidence).toBe('Low')
    expect(rows[0].info.score).toBe(rows[1].info.score)
    expect(rows[0].rank).toBeGreaterThan(rows[1].rank)
  })

  it('preserves zero-pulse taste tie-breaking, open-hours priority, and scheduled-event priority', () => {
    const tasteOpen = makeVenue({
      id: 'taste-open',
      name: 'Zeta Jazz Bar',
      category: 'Bar',
      hours: { friday: '5:00 PM - 2:00 AM' },
    })
    const eventOpen = makeVenue({
      id: 'event-open',
      name: 'Middle Stage',
      category: 'Lounge',
      hours: { friday: '5:00 PM - 2:00 AM' },
    })
    const plainOpen = makeVenue({
      id: 'plain-open',
      name: 'Alpha Lounge',
      category: 'Lounge',
      hours: { friday: '5:00 PM - 2:00 AM' },
    })
    const closedTaste = makeVenue({
      id: 'closed-taste',
      name: 'AAA Closed Bar',
      category: 'Bar',
      hours: { friday: 'Closed' },
    })
    const events: CatalogEvent[] = [
      {
        id: 'ev-1',
        title: 'Acoustic Set',
        date: null,
        startsAt: FRIDAY_9PM_PT.toISOString(),
        endsAt: null,
        venueId: 'event-open',
      },
    ]

    const rows = rankCity(
      [closedTaste, plainOpen, eventOpen, tasteOpen],
      [],
      events,
      FRIDAY_9PM_PT,
      TZ,
      { favoriteCategories: ['bar'], preferredTimes: [] },
      [],
    )

    expect(rows.map((r) => r.v.id)).toEqual(['taste-open', 'event-open', 'plain-open', 'closed-taste'])
  })

  it('keeps total rank strictly below 150 even with all maximum bonuses active', () => {
    const maxed = makeVenue({
      id: 'maxed',
      name: 'Maxed Bar',
      category: 'Bar',
      website: 'https://example.com',
      phone: '206-555-0100',
      hours: { friday: '5:00 PM - 2:00 AM' },
    })
    const crowd = Array.from({ length: 40 }, (_, i) =>
      makeVenue({
        id: `near-${i}`,
        name: `Near ${i}`,
        location: { lat: 47.61 + i / 100000, lng: -122.33, address: `${i} Pike St` },
      }),
    )
    const pulses = [
      makePulse('maxed', 'u1', 'electric', 1, true),
      makePulse('maxed', 'u2', 'electric', 2, true),
      makePulse('maxed', 'u3', 'electric', 3, true),
    ]
    const events: CatalogEvent[] = [
      {
        id: 'ev-max',
        title: 'Headliner',
        date: null,
        startsAt: FRIDAY_9PM_PT.toISOString(),
        endsAt: null,
        venueId: 'maxed',
      },
    ]

    const rows = rankCity(
      [maxed, ...crowd],
      pulses,
      events,
      FRIDAY_9PM_PT,
      TZ,
      { favoriteCategories: ['bar'], preferredTimes: ['nightlife'] },
      ['maxed'],
      { lat: 47.61, lng: -122.33 },
    )

    expect(rows[0].v.id).toBe('maxed')
    expect(rows[0].rank).toBeLessThan(150)
  })
})
