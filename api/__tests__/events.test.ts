import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestLike, ResponseLike } from '../_lib/http'

const { createUserClientMock, createAnonClientMock } = vi.hoisted(() => ({
  createUserClientMock: vi.fn(),
  createAnonClientMock: vi.fn(),
}))

vi.mock('../_lib/supabase-server.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../_lib/supabase-server')>()
  return {
    ...actual,
    createUserClient: (...args: unknown[]) => createUserClientMock(...args),
    createAnonClient: () => createAnonClientMock(),
  }
})

import handler from '../events'

const ENV_KEYS = ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY'] as const

type CapturedResponse = {
  statusCode: number
  headers: Record<string, string>
  body: unknown
  ended: boolean
}

function invoke(req: RequestLike): Promise<CapturedResponse> {
  const state: CapturedResponse = {
    statusCode: 0,
    headers: {},
    body: null,
    ended: false,
  }
  const res: ResponseLike = {
    status(code: number) {
      state.statusCode = code
      return res
    },
    setHeader(name: string, value: string) {
      state.headers[name.toLowerCase()] = value
    },
    json(payload: unknown) {
      state.body = payload
    },
    end() {
      state.ended = true
    },
  }
  return handler(req, res).then(() => state)
}

function mockSupabaseAuthUser(userId: string) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () =>
      new Response(JSON.stringify({ id: userId, email: `${userId}@example.com` }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  )
}

describe('/api/events (Supabase-backed)', () => {
  const previousEnv: Record<string, string | undefined> = {}
  let persistedEvents: Array<Record<string, unknown>> = []

  beforeEach(() => {
    persistedEvents = []
    for (const key of ENV_KEYS) {
      previousEnv[key] = process.env[key]
    }
    process.env.SUPABASE_URL = 'https://pulse.supabase.co'
    process.env.SUPABASE_ANON_KEY = 'test-anon-key'

    createAnonClientMock.mockReset()
    createUserClientMock.mockReset()

    createAnonClientMock.mockImplementation(() => ({
      from: (table: string) => {
        expect(table).toBe('events')
        const chain = {
          select: () => chain,
          in: () => chain,
          is: () => chain,
          order: () => chain,
          limit: async () => ({ data: [...persistedEvents], error: null }),
        }
        return chain
      },
    }))

    createUserClientMock.mockImplementation(() => ({
      from: (table: string) => {
        expect(table).toBe('events')
        return {
          insert: (row: Record<string, unknown>) => ({
            select: () => ({
              single: async () => {
                const stored = {
                  id: row.id ?? `00000000-0000-4000-8000-${String(persistedEvents.length + 1).padStart(12, '0')}`,
                  ...row,
                }
                persistedEvents.push(stored)
                return { data: stored, error: null }
              },
            }),
          }),
        }
      },
    }))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    for (const key of ENV_KEYS) {
      if (previousEnv[key] === undefined) delete process.env[key]
      else process.env[key] = previousEnv[key]
    }
  })

  it('rejects unauthenticated POST with 401 and does not persist to GET /api/events', async () => {
    const postRes = await invoke({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: {
        id: 'evt-security-marker-1',
        venueId: 'venue-marker',
        title: 'security-marker-event',
        startTime: '2026-12-29T00:00:00.000Z',
        unlistedExtraField: 'marker-extra',
      },
    })

    expect(postRes.statusCode).toBe(401)
    expect(persistedEvents).toHaveLength(0)

    const getRes = await invoke({ method: 'GET' })
    expect(getRes.statusCode).toBe(200)
    expect((getRes.body as { data: unknown[] }).data).toHaveLength(0)
  })

  it('rejects POST with an invalid bearer token with 401', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'Invalid JWT' }), { status: 401 }),
    )

    const postRes = await invoke({
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer invalid-token',
      },
      body: {
        id: 'evt-bad-token',
        venueId: 'venue-1',
        title: 'Blocked Event',
        startTime: '2026-12-29T00:00:00.000Z',
      },
    })

    expect(postRes.statusCode).toBe(401)
    expect(persistedEvents).toHaveLength(0)
  })

  it('allows CORS preflight with Authorization header', async () => {
    const res = await invoke({ method: 'OPTIONS' })
    expect(res.statusCode).toBe(200)
    expect(res.ended).toBe(true)
    expect(res.headers['access-control-allow-headers']).toContain('Authorization')
  })

  it('strips unlisted fields and persists only whitelisted fields to Supabase on authenticated POST', async () => {
    mockSupabaseAuthUser('user-whitelist-test')
    const eventUuid = '33333333-3333-4333-8333-333333333333'

    const postRes = await invoke({
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer valid-jwt',
        'x-forwarded-for': '198.51.100.10',
      },
      body: {
        id: eventUuid,
        venueId: 'venue-1',
        title: 'Late Night DJ Set',
        category: 'dj_set',
        startTime: '2026-12-29T22:00:00.000Z',
        endTime: '2026-12-30T02:00:00.000Z',
        unlistedExtraField: 'should-be-stripped',
        createdByUserId: 'spoofed-user',
        rsvps: { attacker: 'going' },
      },
    })

    expect(postRes.statusCode).toBe(201)
    expect(postRes.body).toEqual({
      data: {
        id: eventUuid,
        venueId: 'venue-1',
        title: 'Late Night DJ Set',
        category: 'dj_set',
        startTime: '2026-12-29T22:00:00.000Z',
        endTime: '2026-12-30T02:00:00.000Z',
      },
    })
    expect(persistedEvents).toHaveLength(1)
    expect(persistedEvents[0].unlistedExtraField).toBeUndefined()

    const getRes = await invoke({ method: 'GET' })
    expect(getRes.statusCode).toBe(200)
    expect((getRes.body as { data: Array<{ id: string }> }).data[0].id).toBe(eventUuid)
  })

  it('rejects non-string or oversized fields with 400 without throwing', async () => {
    mockSupabaseAuthUser('user-validation-test')

    const invalidPayloads: unknown[] = [
      null,
      'not-json-object',
      { id: 123, venueId: 'v1', title: 'Ok', startTime: '2026-12-29T00:00:00.000Z' },
      { id: 'e1', venueId: { nested: true }, title: 'Ok', startTime: '2026-12-29T00:00:00.000Z' },
      { id: 'e1', venueId: 'v1', title: ['array'], startTime: '2026-12-29T00:00:00.000Z' },
      { id: 'e1', venueId: 'v1', title: 'a'.repeat(201), startTime: '2026-12-29T00:00:00.000Z' },
      { id: 'x'.repeat(129), venueId: 'v1', title: 'Ok', startTime: '2026-12-29T00:00:00.000Z' },
      { id: 'e1', venueId: 'v1', title: 'Ok', startTime: 1700000000 },
      { id: 'e1', venueId: 'v1', title: 'Ok', startTime: 'not-a-date' },
      { id: 'e1', venueId: 'v1', title: 'Ok', startTime: '2026-12-29T00:00:00.000Z', category: 99 },
      { id: 'e1', venueId: 'v1', title: 'Ok', startTime: '2026-12-29T00:00:00.000Z', endTime: 'z'.repeat(65) },
    ]

    for (const body of invalidPayloads) {
      const res = await invoke({
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer valid-jwt',
          'x-forwarded-for': '198.51.100.11',
        },
        body,
      })
      expect(res.statusCode).toBe(400)
    }

    expect(persistedEvents).toHaveLength(0)
  })

  it('enforces per-user and IP rate limiting with 429', async () => {
    mockSupabaseAuthUser('user-ratelimit-test')

    let lastRes: CapturedResponse | null = null
    for (let i = 0; i < 31; i++) {
      lastRes = await invoke({
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer valid-jwt',
          'x-forwarded-for': '198.51.100.20',
        },
        body: {
          id: `evt-rl-${i}`,
          venueId: 'venue-1',
          title: `Event ${i}`,
          startTime: '2026-12-29T00:00:00.000Z',
        },
      })
      if (i < 30) {
        expect(lastRes.statusCode).toBe(201)
      }
    }

    expect(lastRes?.statusCode).toBe(429)
    expect(lastRes?.headers['retry-after']).toBeDefined()
  })

  it('returns 503 when Supabase credentials are missing', async () => {
    delete process.env.SUPABASE_URL
    delete process.env.VITE_SUPABASE_URL

    const res = await invoke({ method: 'GET' })
    expect(res.statusCode).toBe(503)
  })

  it('returns 403 when Supabase RLS rejects event insert', async () => {
    mockSupabaseAuthUser('non-staff-user')
    createUserClientMock.mockReturnValue({
      from: () => ({
        insert: () => ({
          select: () => ({
            single: async () => ({
              data: null,
              error: { code: '42501', message: 'new row violates row-level security policy' },
            }),
          }),
        }),
      }),
    })

    const res = await invoke({
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer valid-jwt',
        'x-forwarded-for': '198.51.100.99',
      },
      body: {
        id: 'evt-rls-1',
        venueId: 'venue-1',
        title: 'Unauthorized Event',
        startTime: '2026-12-29T00:00:00.000Z',
      },
    })

    expect(res.statusCode).toBe(403)
  })

  it('returns 405 for unsupported methods', async () => {
    const res = await invoke({ method: 'DELETE' })
    expect(res.statusCode).toBe(405)
  })
})
