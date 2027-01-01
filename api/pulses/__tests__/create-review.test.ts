import { beforeEach, describe, expect, it, vi } from 'vitest'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

interface MockState {
  rpcResult: { data: unknown; error: { message: string; code?: string } | null }
  adminAvailable: boolean
  recentAtVenue: Array<{ id: string }>
  venueRow: { name: string; location_lat: number; location_lng: number } | null
  existingTodayPulses: Array<{ id: string }>
  profileRow: { created_at: string } | null
  priorUserPulses: Array<{ reactions: { fire: string[]; eyes: string[]; skull: string[]; lightning: string[] } }>
  insertedRow: Record<string, unknown> | null
  insertError: { message: string; code?: string } | null
  userFromCalls: string[]
  adminFromCalls: string[]
}

const state: MockState = {
  rpcResult: { data: true, error: null },
  adminAvailable: true,
  recentAtVenue: [],
  venueRow: { name: 'Neumos', location_lat: 47.614, location_lng: -122.319 },
  existingTodayPulses: [],
  profileRow: { created_at: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString() },
  priorUserPulses: [],
  insertedRow: null,
  insertError: null,
  userFromCalls: [],
  adminFromCalls: [],
}

const notifyLivePulseMock = vi.fn(async () => ({
  attempted: true,
  sent: 1,
  skipped: 0,
}))

vi.mock('../../_lib/supabase-server.js', () => ({
  createUserClient: () => ({
    from: (table: string) => {
      state.userFromCalls.push(table)
      throw new Error(`Unexpected direct userClient.from(${table})`)
    },
    rpc: async () => state.rpcResult,
  }),
  createAdminClient: () => {
    if (!state.adminAvailable) return null
    return {
      from: (table: string) => {
        state.adminFromCalls.push(table)
        const filters: Array<[string, unknown]> = []
        let selectCols = ''
        const chain: Record<string, unknown> = {}
        chain.select = (cols = '') => {
          selectCols = cols
          return chain
        }
        chain.eq = (col: string, val: unknown) => {
          filters.push([col, val])
          return chain
        }
        chain.is = () => chain
        chain.gte = () => chain
        chain.limit = async () => {
          if (table === 'pulses') {
            if (selectCols === 'reactions') {
              return { data: state.priorUserPulses, error: null }
            }
            const hasUserFilter = filters.some(([col]) => col === 'user_id')
            if (hasUserFilter) {
              return { data: state.recentAtVenue, error: null }
            }
            return { data: state.existingTodayPulses, error: null }
          }
          return { data: [], error: null }
        }
        chain.maybeSingle = async () => {
          if (table === 'venues') return { data: state.venueRow, error: null }
          if (table === 'profiles') return { data: state.profileRow, error: null }
          return { data: null, error: null }
        }
        chain.insert = (row: Record<string, unknown>) => {
          state.insertedRow = row
          return chain
        }
        chain.single = async () => {
          if (state.insertError) {
            return { data: null, error: state.insertError }
          }
          return { data: state.insertedRow, error: null }
        }
        return chain
      },
      rpc: async () => state.rpcResult,
    }
  },
}))

vi.mock('../../_lib/auth.js', () => ({
  requireAuth: () => ({
    ok: true,
    context: { userId: '00000000-0000-4000-8000-000000000001', token: 'tok' },
  }),
}))

vi.mock('../../_lib/rate-limit.js', () => ({
  consume: () => ({ allowed: true, limit: 10, remaining: 9, retryAfterMs: 0 }),
}))

vi.mock('../../_lib/moderation.js', () => ({
  checkContent: ({ content }: { content: string }) => ({
    allowed: true,
    reasons: [],
    severity: 'low',
    sanitized: content,
  }),
}))

vi.mock('../../_lib/web-push-live.js', () => ({
  notifyLivePulse: (...args: unknown[]) => notifyLivePulseMock(...args),
}))

import handler from '../create.ts'

function mockRes() {
  const headers = new Map<string, string>()
  return {
    statusCode: 200,
    body: null as { data?: { pulse?: Record<string, unknown> }; error?: { code?: string; message?: string } } | null,
    setHeader: (k: string, v: string) => headers.set(k, v),
    status: function (code: number) {
      this.statusCode = code
      return this
    },
    json: function (body: unknown) {
      this.body = body as typeof this.body
      return this
    },
    end: function () {
      return this
    },
    headers,
  }
}

describe('POST /api/pulses/create live reviews', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.rpcResult = { data: true, error: null }
    state.adminAvailable = true
    state.recentAtVenue = []
    state.venueRow = { name: 'Neumos', location_lat: 47.614, location_lng: -122.319 }
    state.existingTodayPulses = []
    state.profileRow = { created_at: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString() }
    state.priorUserPulses = []
    state.insertedRow = null
    state.insertError = null
    state.userFromCalls = []
    state.adminFromCalls = []
  })

  it('rejects a review without a caption', async () => {
    const res = mockRes()
    await handler(
      {
        method: 'POST',
        headers: {},
        body: { venueId: 'venue-1', energyRating: 'buzzing', kind: 'review' },
      } as never,
      res as never,
    )
    expect(res.statusCode).toBe(400)
  })

  it('marks on-site user verified within 0.062 miles, generates UUID, sanitizes door_chips, and computes credibility + pioneer on server', async () => {
    // 12 prior pulses with 6 reactions each -> +0.1 volume + 0.1 engagement = 1.2
    state.priorUserPulses = Array.from({ length: 12 }, () => ({
      reactions: { fire: ['u1', 'u2', 'u3'], eyes: ['u4'], skull: ['u5'], lightning: ['u6'] },
    }))
    state.existingTodayPulses = []

    const res = mockRes()
    await handler(
      {
        method: 'POST',
        headers: {},
        body: {
          venueId: 'venue-1',
          energyRating: 'electric',
          caption: 'Room is packed',
          kind: 'review',
          doorChips: ['energy', 'invalid-chip', 'line', 'line'],
          lat: 47.6141,
          lng: -122.3191,
        },
      } as never,
      res as never,
    )

    expect(res.statusCode).toBe(201)
    expect(state.userFromCalls).toEqual([])
    expect(state.insertedRow).not.toBeNull()
    expect(String(state.insertedRow?.id)).toMatch(UUID_REGEX)
    expect(state.insertedRow?.location_verified).toBe(true)
    expect(state.insertedRow?.door_chips).toEqual(['line', 'energy'])
    expect(state.insertedRow?.credibility_weight).toBe(1.2)
    expect(state.insertedRow?.is_pioneer).toBe(true)
    expect(res.body?.data?.pulse?.location_verified).toBe(true)
    expect(notifyLivePulseMock).toHaveBeenCalledTimes(1)
  })

  it('rejects off-site spoofing attempts by forcing location_verified to false', async () => {
    state.existingTodayPulses = [{ id: 'earlier-pulse' }]

    const res = mockRes()
    await handler(
      {
        method: 'POST',
        headers: {},
        body: {
          venueId: 'venue-1',
          energyRating: 'electric',
          caption: 'Spoofing from downtown',
          kind: 'review',
          locationVerified: true,
          lat: 47.75,
          lng: -122.5,
        },
      } as never,
      res as never,
    )

    expect(res.statusCode).toBe(201)
    expect(state.insertedRow?.location_verified).toBe(false)
    expect(state.insertedRow?.is_pioneer).toBe(false)
    expect(res.body?.data?.pulse?.location_verified).toBe(false)
  })

  it('allows posting without GPS coordinates and marks location_verified false', async () => {
    const res = mockRes()
    await handler(
      {
        method: 'POST',
        headers: {},
        body: {
          venueId: 'venue-1',
          energyRating: 'buzzing',
          caption: 'No GPS granted',
          kind: 'review',
          locationVerified: true,
        },
      } as never,
      res as never,
    )

    expect(res.statusCode).toBe(201)
    expect(state.insertedRow?.location_verified).toBe(false)
    expect(res.body?.data?.pulse?.location_verified).toBe(false)
  })

  it('enforces 2-minute per-venue cooldown', async () => {
    state.recentAtVenue = [{ id: 'recent-1' }]

    const res = mockRes()
    await handler(
      {
        method: 'POST',
        headers: {},
        body: {
          venueId: 'venue-1',
          energyRating: 'buzzing',
          caption: 'Posting again too fast',
          kind: 'review',
        },
      } as never,
      res as never,
    )

    expect(res.statusCode).toBe(429)
    expect(res.body?.error?.code).toBe('venue_cooldown')
    expect(state.insertedRow).toBeNull()
  })

  it('enforces SQL rate-limit RPC and returns 401 on auth failure', async () => {
    state.rpcResult = { data: null, error: { message: 'Sign in required to create a pulse', code: '42501' } }

    const res = mockRes()
    await handler(
      {
        method: 'POST',
        headers: {},
        body: {
          venueId: 'venue-1',
          energyRating: 'buzzing',
          caption: 'Forged JWT test',
          kind: 'review',
        },
      } as never,
      res as never,
    )

    expect(res.statusCode).toBe(401)
    expect(state.insertedRow).toBeNull()
  })

  it('returns clean 500 without leaking service role env name when admin client is unavailable', async () => {
    state.adminAvailable = false

    const res = mockRes()
    await handler(
      {
        method: 'POST',
        headers: {},
        body: {
          venueId: 'venue-1',
          energyRating: 'buzzing',
          caption: 'Server misconfig check',
          kind: 'review',
        },
      } as never,
      res as never,
    )

    expect(res.statusCode).toBe(500)
    expect(JSON.stringify(res.body)).not.toContain('SUPABASE_SERVICE_ROLE_KEY')
  })
})
