import { describe, expect, it } from 'vitest'
import type { Pulse, Venue } from '../types'
import { buildTonightDigest, shouldShowTonightDigest, TONIGHT_DIGEST_QUIET } from '../tonight-digest'

function venue(): Venue {
  return {
    id: 'neumos',
    name: 'Neumos',
    location: { lat: 47.61, lng: -122.32, address: '' },
    pulseScore: 0,
  }
}

function pulse(createdAt: string): Pulse {
  return {
    id: 'p1',
    userId: 'u1',
    venueId: 'neumos',
    photos: [],
    energyRating: 'electric',
    createdAt,
    expiresAt: createdAt,
    reactions: { fire: [], eyes: [], skull: [], lightning: [] },
    views: 0,
  }
}

describe('tonight digest', () => {
  it('lists followed venues that went live, else honest quiet', () => {
    const now = new Date('2026-09-14T03:10:00.000Z')
    const live = buildTonightDigest({
      venues: [venue()],
      pulses: [pulse('2026-09-14T01:00:00.000Z')],
      followedVenueIds: ['neumos'],
      now,
    })
    expect(live.kind).toBe('live')
    expect(live.body).toContain('Neumos')

    const quiet = buildTonightDigest({
      venues: [venue()],
      pulses: [],
      followedVenueIds: ['neumos'],
      now,
    })
    expect(quiet.kind).toBe('quiet')
    expect(quiet.title).toBe(TONIGHT_DIGEST_QUIET)
  })

  it('fires once at 8pm local', () => {
    const eight = new Date('2026-09-14T03:05:00.000Z')
    expect(shouldShowTonightDigest({ now: eight, lastShownDateKey: null })).toBe(true)
    expect(shouldShowTonightDigest({ now: eight, lastShownDateKey: '2026-09-13' })).toBe(false)
    expect(shouldShowTonightDigest({ now: new Date('2026-09-14T18:00:00.000Z'), lastShownDateKey: null })).toBe(false)
  })

  it('fires at 8pm local for Eastern and Central markets across standard and daylight time', () => {
    // July (EDT UTC-4 / CDT UTC-5): 00:05Z = 8:05 PM EDT in New York, 7:05 PM CDT in Chicago
    const nyEightJuly = new Date('2026-07-15T00:05:00.000Z')
    expect(shouldShowTonightDigest({ now: nyEightJuly, lastShownDateKey: null, timeZone: 'America/New_York' })).toBe(true)
    expect(shouldShowTonightDigest({ now: nyEightJuly, lastShownDateKey: null, timeZone: 'America/Chicago' })).toBe(false)
    expect(shouldShowTonightDigest({ now: nyEightJuly, lastShownDateKey: null, timeZone: 'America/Los_Angeles' })).toBe(false)

    // January (EST UTC-5 / CST UTC-6): 02:05Z = 8:05 PM CST in Chicago, 9:05 PM EST in New York
    const chiEightJan = new Date('2026-01-15T02:05:00.000Z')
    expect(shouldShowTonightDigest({ now: chiEightJan, lastShownDateKey: null, timeZone: 'America/Chicago' })).toBe(true)
    expect(shouldShowTonightDigest({ now: chiEightJan, lastShownDateKey: null, timeZone: 'America/New_York' })).toBe(false)
  })
})
