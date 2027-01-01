import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const sendNotificationMock = vi.fn(async () => undefined)
const setVapidDetailsMock = vi.fn()

vi.mock('web-push', () => ({
  setVapidDetails: (...args: unknown[]) => setVapidDetailsMock(...args),
  sendNotification: (...args: unknown[]) => sendNotificationMock(...args),
}))

import { notifyLaunchQuietCity } from '../../_lib/launch-quiet-push.js'
import { coastCityByKey } from '../../../src/lib/coast-cities.js'
import type { Venue } from '../../../src/lib/types.js'

function makeAdminMock(tables: {
  follows: Array<Record<string, unknown>>
  pushTokens: Array<Record<string, unknown>>
  notices?: Array<Record<string, unknown>>
  mutes?: Array<Record<string, unknown>>
}) {
  const upserts: Array<{ table: string; payload: unknown }> = []
  const admin = {
    from: (table: string) => {
      if (table === 'launch_quiet_notices') {
        return {
          select: () => ({
            eq: (_col: string, cityKey: string) => ({
              maybeSingle: async () => ({
                data: (tables.notices ?? []).find((n) => n.city_key === cityKey) ?? null,
                error: null,
              }),
            }),
          }),
          upsert: async (payload: unknown) => {
            upserts.push({ table, payload })
            return { error: null }
          },
        }
      }
      if (table === 'follows') {
        return {
          select: () => ({
            eq: () => ({
              is: () => ({
                in: async (_col: string, venueIds: string[]) => ({
                  data: tables.follows.filter((f) => venueIds.includes(String(f.target_venue_id))),
                  error: null,
                }),
              }),
            }),
          }),
        }
      }
      if (table === 'pulses') {
        return {
          select: () => ({
            not: () => ({
              limit: async () => ({ data: [], error: null }),
            }),
          }),
        }
      }
      if (table === 'launch_quiet_mutes') {
        return {
          select: () => ({
            eq: async (_col: string, cityKey: string) => ({
              data: (tables.mutes ?? []).filter((m) => m.city_key === cityKey),
              error: null,
            }),
          }),
        }
      }
      if (table === 'push_tokens') {
        return {
          select: () => ({
            eq: async () => ({
              data: tables.pushTokens,
              error: null,
            }),
          }),
        }
      }
      throw new Error(`Unexpected table: ${table}`)
    },
  } as unknown as SupabaseClient
  return { admin, upserts }
}

const vapidEnv = {
  VAPID_PUBLIC_KEY: 'BPublicKey',
  VAPID_PRIVATE_KEY: 'PrivateKey',
  VITE_VAPID_PUBLIC_KEY: 'BPublicKey',
  VAPID_SUBJECT: 'mailto:ops@pulse.local',
}

describe('notifyLaunchQuietCity (Seattle + national markets with per-subscriber timezones)', () => {
  beforeEach(() => {
    sendNotificationMock.mockClear()
    setVapidDetailsMock.mockClear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('sends Web Push for Seattle during 9pm Pacific while honoring quiet hours and mutes', async () => {
    const seattle = coastCityByKey('seattle')!
    const venues: Venue[] = [
      {
        id: 'sea-neumos',
        name: 'Neumos',
        city: 'Seattle',
        state: 'WA',
        neighborhood: 'Capitol Hill',
        location: { lat: 47.61, lng: -122.32, address: 'Pike' },
        pulseScore: 0,
        inventorySource: 'curated-seed',
        seeded: true,
      },
    ]
    const { admin } = makeAdminMock({
      follows: [
        { follower_id: 'u-awake', target_venue_id: 'sea-neumos', surge_muted: false },
        { follower_id: 'u-muted', target_venue_id: 'sea-neumos', surge_muted: true },
        { follower_id: 'u-east-quiet', target_venue_id: 'sea-neumos', surge_muted: false },
      ],
      pushTokens: [
        {
          user_id: 'u-awake',
          token: 'https://push.example/awake',
          p256dh: 'p1',
          auth: 'a1',
          quiet_hours_start: 22,
          quiet_hours_end: 7,
          timezone: 'America/Los_Angeles',
        },
        {
          user_id: 'u-muted',
          token: 'https://push.example/muted',
          p256dh: 'p2',
          auth: 'a2',
          quiet_hours_start: null,
          quiet_hours_end: null,
          timezone: 'America/Los_Angeles',
        },
        {
          // At 21:00 PDT (04:00Z), America/New_York is 00:00 EDT -> inside 22..7 quiet hours!
          user_id: 'u-east-quiet',
          token: 'https://push.example/east',
          p256dh: 'p3',
          auth: 'a3',
          quiet_hours_start: 22,
          quiet_hours_end: 7,
          timezone: 'America/New_York',
        },
      ],
    })

    const result = await notifyLaunchQuietCity(admin, {
      city: seattle,
      venues,
      pulses: [],
      now: new Date('2026-10-10T04:00:00.000Z'), // 21:00 PDT
      env: vapidEnv,
    })

    expect(result).toEqual({ attempted: true, sent: 1, skipped: 2, reason: 'ok' })
    expect(sendNotificationMock).toHaveBeenCalledTimes(1)
    expect(sendNotificationMock.mock.calls[0]?.[0]).toEqual({
      endpoint: 'https://push.example/awake',
      keys: { p256dh: 'p1', auth: 'a1' },
    })
  })

  it('sends Web Push for New York at 9pm Eastern even when Pacific is 6pm', async () => {
    const nyc = coastCityByKey('new-york')!
    const venues: Venue[] = [
      {
        id: 'nyc-elsewhere',
        name: 'Elsewhere',
        city: 'New York',
        state: 'NY',
        neighborhood: 'Bushwick',
        location: { lat: 40.7, lng: -73.92, address: 'Johnson Ave' },
        pulseScore: 0,
        inventorySource: 'curated-seed',
        seeded: true,
      },
    ]
    const { admin } = makeAdminMock({
      follows: [{ follower_id: 'u-nyc', target_venue_id: 'nyc-elsewhere', surge_muted: false }],
      pushTokens: [
        {
          user_id: 'u-nyc',
          token: 'https://push.example/nyc',
          p256dh: 'p1',
          auth: 'a1',
          quiet_hours_start: 22,
          quiet_hours_end: 7,
          timezone: 'America/New_York',
        },
      ],
    })

    const result = await notifyLaunchQuietCity(admin, {
      city: nyc,
      venues,
      pulses: [],
      now: new Date('2026-10-10T01:00:00.000Z'), // 21:00 EDT / 18:00 PDT
      env: vapidEnv,
    })

    expect(result).toEqual({ attempted: true, sent: 1, skipped: 0, reason: 'ok' })
    expect(sendNotificationMock).toHaveBeenCalledTimes(1)
  })
})
