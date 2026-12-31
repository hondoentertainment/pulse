import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  authorizeCronNightCoach,
  cronNightCoachNoopPayload,
  hasCronVapid,
  planNightCoachJob,
} from '../../../src/lib/cron-night-coach'
import type { Pulse, Venue } from '../../../src/lib/types'

function venue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: 'neumos',
    name: 'Neumos',
    neighborhood: 'Capitol Hill',
    location: { lat: 47.61, lng: -122.32, address: 'Pike' },
    pulseScore: 0,
    ...overrides,
  }
}

function pulse(overrides: Partial<Pulse> = {}): Pulse {
  return {
    id: 'p1',
    userId: 'u1',
    venueId: 'neumos',
    photos: [],
    energyRating: 'electric',
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 90 * 60 * 1000).toISOString(),
    reactions: { fire: [], eyes: [], skull: [], lightning: [] },
    views: 0,
    ...overrides,
  }
}

describe('authorizeCronNightCoach', () => {
  it('no-ops without CRON_SECRET and never invents one', () => {
    expect(authorizeCronNightCoach({ authorization: 'Bearer x' }, {})).toEqual({
      authorized: false,
      noop: true,
      reason: 'missing_secret',
    })
    expect(cronNightCoachNoopPayload('missing_secret').reason).toBe('missing_secret')
  })

  it('accepts the existing secret via Bearer or x-cron-secret', () => {
    const env = { CRON_SECRET: 'already-there' }
    expect(authorizeCronNightCoach({ authorization: 'Bearer already-there' }, env).authorized).toBe(true)
    expect(authorizeCronNightCoach({ cronSecretHeader: 'already-there' }, env).authorized).toBe(true)
    expect(authorizeCronNightCoach({ authorization: 'Bearer nope' }, env).reason).toBe('unauthorized')
  })

  it('does not treat missing VAPID as a reason to invent keys', () => {
    expect(hasCronVapid({})).toBe(false)
    expect(hasCronVapid({ VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv' })).toBe(true)
  })

  it('wires /api/cron/night-coach in vercel.json without inventing CRON_SECRET', () => {
    const vercel = JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8')) as {
      crons?: Array<{ path?: string; schedule?: string }>
    }
    expect(vercel.crons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: '/api/cron/night-coach', schedule: '0 * * * *' }),
      ]),
    )
    expect(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8')).not.toMatch(/CRON_SECRET\s*=/)
  })
})

describe('planNightCoachJob', () => {
  it('plans a live digest at 8pm Pacific when a followed room pulsed', () => {
    const now = new Date('2026-09-14T03:10:00.000Z')
    const plan = planNightCoachJob({
      now,
      venues: [venue()],
      pulses: [pulse({ createdAt: '2026-09-14T01:00:00.000Z' })],
      followedVenueIds: ['neumos'],
    })
    expect(plan.digest?.kind).toBe('live')
    expect(plan.digest?.venues[0]?.id).toBe('neumos')
  })

  it('plans quiet-night only when Surging is empty around 9pm', () => {
    const now = new Date('2026-09-14T04:10:00.000Z')
    const empty = planNightCoachJob({
      now,
      venues: [venue()],
      pulses: [],
      followedVenueIds: ['neumos'],
    })
    expect(empty.quiet?.body).toMatch(/Be the first at Neumos/)
    const busy = planNightCoachJob({
      now,
      venues: [venue()],
      pulses: [pulse({ createdAt: '2026-09-14T03:50:00.000Z' })],
      followedVenueIds: ['neumos'],
    })
    expect(busy.quiet).toBeNull()
  })

  it('plans digests at 8pm and quiet-night notes at 9pm in each followed venue’s IANA market timezone', () => {
    const chicagoVenue = venue({
      id: 'chi-smartbar',
      name: 'Smartbar',
      city: 'Chicago',
      state: 'IL',
      neighborhood: 'Wrigleyville',
      location: { lat: 41.948, lng: -87.654, address: 'Clark St' },
    })
    const nyVenue = venue({
      id: 'ny-elsewhere',
      name: 'Elsewhere',
      city: 'New York',
      state: 'NY',
      neighborhood: 'Bushwick',
      location: { lat: 40.709, lng: -73.923, address: 'Johnson Ave' },
    })
    const denverVenue = venue({
      id: 'den-cervantes',
      name: 'Cervantes',
      city: 'Denver',
      state: 'CO',
      neighborhood: 'Five Points',
      location: { lat: 39.754, lng: -104.978, address: 'Welton St' },
    })

    // 2026-07-15T01:10:00Z = 9:10 PM EDT (NY quiet), 8:10 PM CDT (Chicago digest), 7:10 PM MDT (Denver off-hour)
    const now = new Date('2026-07-15T01:10:00.000Z')
    const nyPlan = planNightCoachJob({
      now,
      venues: [chicagoVenue, nyVenue, denverVenue],
      pulses: [],
      followedVenueIds: ['ny-elsewhere'],
    })
    expect(nyPlan.timeZone).toBe('America/New_York')
    expect(nyPlan.digest).toBeNull()
    expect(nyPlan.quiet?.venueId).toBe('ny-elsewhere')

    const chiPlan = planNightCoachJob({
      now,
      venues: [chicagoVenue, nyVenue, denverVenue],
      pulses: [],
      followedVenueIds: ['chi-smartbar'],
    })
    expect(chiPlan.timeZone).toBe('America/Chicago')
    expect(chiPlan.digest?.kind).toBe('quiet')
    expect(chiPlan.quiet).toBeNull()

    const denPlan = planNightCoachJob({
      now,
      venues: [chicagoVenue, nyVenue, denverVenue],
      pulses: [],
      followedVenueIds: ['den-cervantes'],
    })
    expect(denPlan.timeZone).toBe('America/Denver')
    expect(denPlan.digest).toBeNull()
    expect(denPlan.quiet).toBeNull()
  })
})
