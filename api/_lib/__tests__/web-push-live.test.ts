import { beforeEach, describe, expect, it, vi } from 'vitest'
import { encodeGlancePush } from '../../../src/lib/glance-push.js'
import { venueSurgeNotifyPayload } from '../../../src/lib/venue-surge-notify.js'

const {
  mockCreateAdminClient,
  mockSendNotification,
  mockSetVapidDetails,
} = vi.hoisted(() => ({
  mockCreateAdminClient: vi.fn(),
  mockSendNotification: vi.fn(),
  mockSetVapidDetails: vi.fn(),
}))

vi.mock('../supabase-server.js', () => ({
  createAdminClient: mockCreateAdminClient,
}))

vi.mock('web-push', () => ({
  setVapidDetails: mockSetVapidDetails,
  sendNotification: mockSendNotification,
}))

import {
  deliverWebPush,
  hasVapidKeys,
  hasVenueSurgeVapid,
  notifyLivePulse,
} from '../web-push-live.js'

const VALID_VAPID_ENV = {
  VAPID_PUBLIC_KEY: 'test-public-key',
  VAPID_PRIVATE_KEY: 'test-private-key',
  VITE_VAPID_PUBLIC_KEY: 'test-public-key',
  VAPID_SUBJECT: 'mailto:ops@pulse.local',
}

interface MockDbState {
  follows: Array<{ follower_id: string; surge_muted?: boolean | null }>
  pushTokens: Array<{
    user_id: string
    token: string
    p256dh: string
    auth: string
    lat?: number | null
    lng?: number | null
    scope?: string | null
    platform?: string
    quiet_hours_start?: number | null
    quiet_hours_end?: number | null
  }>
  recentPulses: Array<{ id: string; energy_rating: string }>
  lastNotifiedAt?: string | null
  deleteTokenError?: { message: string } | null
  deleteTokenThrows?: boolean
}

function makeAdminMock(state: MockDbState) {
  const deletedTokens: Array<Record<string, unknown>> = []
  const insertedNotifications: unknown[] = []

  const admin = {
    from(table: string) {
      if (table === 'follows') {
        return {
          select() {
            return {
              eq() {
                return {
                  eq() {
                    return {
                      is: async () => ({ data: state.follows, error: null }),
                    }
                  },
                }
              },
            }
          },
        }
      }
      if (table === 'push_tokens') {
        return {
          select() {
            return {
              eq: async () => ({ data: state.pushTokens, error: null }),
            }
          },
          delete() {
            const filters: Record<string, unknown> = {}
            const chain = {
              eq(col: string, val: unknown) {
                filters[col] = val
                return chain
              },
              then(
                resolve: (value: { error: { message: string } | null }) => unknown,
                reject?: (reason: unknown) => unknown,
              ) {
                deletedTokens.push({ ...filters })
                if (state.deleteTokenThrows) {
                  return Promise.reject(new Error('db delete failed')).then(resolve, reject)
                }
                return Promise.resolve({ error: state.deleteTokenError ?? null }).then(resolve, reject)
              },
            }
            return chain
          },
        }
      }
      if (table === 'pulses') {
        return {
          select() {
            return {
              eq() {
                return {
                  gte() {
                    return {
                      order() {
                        return {
                          limit: async () => ({ data: state.recentPulses, error: null }),
                        }
                      },
                    }
                  },
                }
              },
            }
          },
        }
      }
      if (table === 'venue_surge_notices') {
        return {
          select() {
            return {
              eq() {
                return {
                  maybeSingle: async () => ({
                    data: state.lastNotifiedAt ? { notified_at: state.lastNotifiedAt } : null,
                    error: null,
                  }),
                }
              },
            }
          },
          update() {
            return {
              eq() {
                return {
                  lte() {
                    return {
                      select: async () => ({ data: [], error: null }),
                    }
                  },
                }
              },
            }
          },
          insert: async () => ({ error: null }),
        }
      }
      if (table === 'notifications') {
        return {
          insert: async (rows: unknown) => {
            insertedNotifications.push(rows)
            return { error: null }
          },
        }
      }
      throw new Error(`Unexpected table: ${table}`)
    },
  }

  return { admin, deletedTokens, insertedNotifications }
}

describe('notifyLivePulse', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSendNotification.mockResolvedValue(undefined)
  })

  it('no-ops honestly when VAPID keys are missing', async () => {
    expect(hasVapidKeys({})).toBe(false)
    const result = await notifyLivePulse(
      { venueId: 'neumos', venueName: 'Neumos', caption: 'Packed' },
      {},
    )
    expect(result).toEqual({
      attempted: false,
      sent: 0,
      skipped: 0,
      reason: 'missing_vapid',
    })
  })

  it('encodes Electric surge glances with kind, tag, and a venue deep link', () => {
    const encoded = JSON.parse(encodeGlancePush(venueSurgeNotifyPayload({
      venueId: 'neumos',
      venueName: 'Neumos',
    }))) as {
      title: string
      body: string
      data: { url: string; kind: string; tag: string; renotify: boolean }
    }
    expect(encoded.title).toBe('Neumos · Surging')
    expect(encoded.body).toBe('Electric right now')
    expect(encoded.data).toEqual({
      url: '/venue/neumos?highlight=surge',
      kind: 'venue_surge',
      tag: 'venue-surge:neumos',
      renotify: true,
    })
  })

  it('requires both public and private keys for the shared sender', () => {
    expect(hasVapidKeys({ VAPID_PUBLIC_KEY: 'only-public' })).toBe(false)
    expect(hasVapidKeys({ VAPID_PRIVATE_KEY: 'only-private' })).toBe(false)
    expect(hasVapidKeys({
      VAPID_PUBLIC_KEY: 'public',
      VAPID_PRIVATE_KEY: 'private',
    })).toBe(true)
  })

  it('stays a surge no-op unless the Vite public key matches the server key', () => {
    expect(hasVenueSurgeVapid({})).toBe(false)
    expect(hasVenueSurgeVapid({
      VAPID_PUBLIC_KEY: 'public',
      VAPID_PRIVATE_KEY: 'private',
    })).toBe(false)
    expect(hasVenueSurgeVapid({
      VAPID_PUBLIC_KEY: 'public',
      VAPID_PRIVATE_KEY: 'private',
      VITE_VAPID_PUBLIC_KEY: 'other',
    })).toBe(false)
    expect(hasVenueSurgeVapid({
      VAPID_PUBLIC_KEY: 'public',
      VAPID_PRIVATE_KEY: 'private',
      VITE_VAPID_PUBLIC_KEY: 'public',
    })).toBe(true)
  })

  it('excludes the newly persisted pulseId from priorEnergies so Electric surges send', async () => {
    const { admin } = makeAdminMock({
      follows: [{ follower_id: 'fan-1', surge_muted: false }],
      pushTokens: [
        {
          user_id: 'fan-1',
          token: 'https://push.example/fan-1',
          p256dh: 'p256dh-1',
          auth: 'auth-1',
          scope: 'followed',
          platform: 'web',
        },
      ],
      recentPulses: [
        { id: 'pulse-new', energy_rating: 'electric' },
        { id: 'pulse-older', energy_rating: 'buzzing' },
      ],
    })
    mockCreateAdminClient.mockReturnValue(admin)

    const result = await notifyLivePulse(
      {
        venueId: 'neumos',
        venueName: 'Neumos',
        pulseId: 'pulse-new',
        authorUserId: 'author-1',
        energyRating: 'electric',
      },
      VALID_VAPID_ENV,
    )

    expect(result).toEqual({ attempted: true, sent: 1, skipped: 0, reason: 'ok' })
    expect(mockSendNotification).toHaveBeenCalledTimes(1)
    const sentPayload = JSON.parse(mockSendNotification.mock.calls[0][1] as string) as {
      data: { url: string }
    }
    expect(sentPayload.data.url).toBe('/venue/neumos?highlight=surge')
  })

  it('delivers surge pushes to matched nearby subscribers and still honors mute and scope', async () => {
    const { admin } = makeAdminMock({
      follows: [
        { follower_id: 'fan-1', surge_muted: false },
        { follower_id: 'muted-fan', surge_muted: true },
      ],
      pushTokens: [
        {
          user_id: 'fan-1',
          token: 'https://push.example/fan-1',
          p256dh: 'p256dh-1',
          auth: 'auth-1',
          scope: 'followed',
          platform: 'web',
        },
        {
          user_id: 'muted-fan',
          token: 'https://push.example/muted-fan',
          p256dh: 'p256dh-m',
          auth: 'auth-m',
          scope: 'followed',
          platform: 'web',
        },
        {
          user_id: 'nearby-1',
          token: 'https://push.example/nearby-1',
          p256dh: 'p256dh-n1',
          auth: 'auth-n1',
          lat: 47.614,
          lng: -122.319,
          scope: 'nearby',
          platform: 'web',
        },
        {
          user_id: 'followed-only-nearby',
          token: 'https://push.example/followed-only',
          p256dh: 'p256dh-fo',
          auth: 'auth-fo',
          lat: 47.614,
          lng: -122.319,
          scope: 'followed',
          platform: 'web',
        },
      ],
      recentPulses: [{ id: 'pulse-new', energy_rating: 'electric' }],
    })
    mockCreateAdminClient.mockReturnValue(admin)

    const result = await notifyLivePulse(
      {
        venueId: 'neumos',
        venueName: 'Neumos',
        pulseId: 'pulse-new',
        authorUserId: 'author-1',
        energyRating: 'electric',
        venueLocation: { lat: 47.6139, lng: -122.3197 },
      },
      VALID_VAPID_ENV,
    )

    expect(result).toEqual({ attempted: true, sent: 2, skipped: 1, reason: 'ok' })
    const sentEndpoints = mockSendNotification.mock.calls.map(
      (call) => (call[0] as { endpoint: string }).endpoint,
    )
    expect(sentEndpoints.sort()).toEqual([
      'https://push.example/fan-1',
      'https://push.example/nearby-1',
    ])
  })

  it('prunes 404 and 410 push_tokens rows without aborting remaining deliveries', async () => {
    const { admin, deletedTokens } = makeAdminMock({
      follows: [],
      pushTokens: [
        {
          user_id: 'expired-404',
          token: 'https://push.example/404',
          p256dh: 'p1',
          auth: 'a1',
          lat: 47.614,
          lng: -122.319,
          scope: 'nearby',
          platform: 'web',
        },
        {
          user_id: 'expired-410',
          token: 'https://push.example/410',
          p256dh: 'p2',
          auth: 'a2',
          lat: 47.614,
          lng: -122.319,
          scope: 'nearby',
          platform: 'web',
        },
        {
          user_id: 'server-500',
          token: 'https://push.example/500',
          p256dh: 'p3',
          auth: 'a3',
          lat: 47.614,
          lng: -122.319,
          scope: 'nearby',
          platform: 'web',
        },
        {
          user_id: 'healthy',
          token: 'https://push.example/ok',
          p256dh: 'p4',
          auth: 'a4',
          lat: 47.614,
          lng: -122.319,
          scope: 'nearby',
          platform: 'web',
        },
      ],
      recentPulses: [{ id: 'pulse-new', energy_rating: 'electric' }],
    })
    mockCreateAdminClient.mockReturnValue(admin)

    mockSendNotification
      .mockRejectedValueOnce(Object.assign(new Error('Not Found'), { statusCode: 404 }))
      .mockRejectedValueOnce(Object.assign(new Error('Gone'), { statusCode: 410 }))
      .mockRejectedValueOnce(Object.assign(new Error('Server Error'), { statusCode: 500 }))
      .mockResolvedValueOnce(undefined)

    const result = await notifyLivePulse(
      {
        venueId: 'neumos',
        venueName: 'Neumos',
        pulseId: 'pulse-new',
        authorUserId: 'author-1',
        energyRating: 'electric',
        venueLocation: { lat: 47.6139, lng: -122.3197 },
      },
      VALID_VAPID_ENV,
    )

    expect(result).toEqual({ attempted: true, sent: 1, skipped: 3, reason: 'ok' })
    expect(deletedTokens).toEqual([
      { user_id: 'expired-404', token: 'https://push.example/404', platform: 'web' },
      { user_id: 'expired-410', token: 'https://push.example/410', platform: 'web' },
    ])
  })

  it('ignores delete errors during expired token cleanup so remaining deliveries proceed', async () => {
    const { admin, deletedTokens } = makeAdminMock({
      follows: [],
      pushTokens: [
        {
          user_id: 'expired-410',
          token: 'https://push.example/410',
          p256dh: 'p1',
          auth: 'a1',
          lat: 47.614,
          lng: -122.319,
          scope: 'nearby',
          platform: 'web',
        },
        {
          user_id: 'healthy',
          token: 'https://push.example/ok',
          p256dh: 'p2',
          auth: 'a2',
          lat: 47.614,
          lng: -122.319,
          scope: 'nearby',
          platform: 'web',
        },
      ],
      recentPulses: [{ id: 'pulse-new', energy_rating: 'electric' }],
      deleteTokenThrows: true,
    })
    mockCreateAdminClient.mockReturnValue(admin)

    mockSendNotification
      .mockRejectedValueOnce(Object.assign(new Error('Gone'), { statusCode: 410 }))
      .mockResolvedValueOnce(undefined)

    const result = await notifyLivePulse(
      {
        venueId: 'neumos',
        venueName: 'Neumos',
        pulseId: 'pulse-new',
        authorUserId: 'author-1',
        energyRating: 'electric',
        venueLocation: { lat: 47.6139, lng: -122.3197 },
      },
      VALID_VAPID_ENV,
    )

    expect(deletedTokens).toHaveLength(1)
    expect(result).toEqual({ attempted: true, sent: 1, skipped: 1, reason: 'ok' })
  })

  it('preserves deliverWebPush boolean return value when onExpired is omitted', async () => {
    mockSendNotification.mockRejectedValueOnce(Object.assign(new Error('Gone'), { statusCode: 410 }))
    const ok = await deliverWebPush(
      { endpoint: 'https://push.example/gone', keys: { p256dh: 'p', auth: 'a' } },
      venueSurgeNotifyPayload({ venueId: 'neumos', venueName: 'Neumos' }),
      { publicKey: 'pub', privateKey: 'priv', subject: 'mailto:ops@pulse.local' },
    )
    expect(ok).toBe(false)
  })
})
