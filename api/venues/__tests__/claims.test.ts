import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  sessionEmail: 'personal@gmail.com',
  rateAllowed: true,
  upsertData: {
    id: 'claim-1',
    venue_id: 'venue-1',
    user_id: 'user-1',
    status: 'pending',
    work_email: null as string | null,
    work_email_confirmed_at: null as string | null,
  },
  rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
}))

vi.mock('../../_lib/supabase-server.js', () => ({
  createUserClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          order: async () => ({ data: [], error: null }),
        }),
      }),
      upsert: (payload: Record<string, unknown>) => ({
        select: () => ({
          single: async () => ({
            data: {
              ...state.upsertData,
              work_email: payload.work_email ?? null,
            },
            error: null,
          }),
        }),
      }),
    }),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args })
      if (fn === 'create_venue_claim_verification_token') {
        return { data: { id: 'tok-1' }, error: null }
      }
      if (fn === 'try_verify_venue_claim_by_email_domain') {
        return {
          data: {
            ...state.upsertData,
            status: 'verified',
            work_email: state.sessionEmail,
            work_email_confirmed_at: '2026-09-12T00:00:00.000Z',
          },
          error: null,
        }
      }
      return { data: null, error: null }
    },
  }),
}))

vi.mock('../../_lib/auth.js', () => ({
  requireAuth: () => ({
    ok: true,
    context: {
      userId: 'user-1',
      token: 'tok',
      claims: { sub: 'user-1', email: state.sessionEmail },
    },
  }),
}))

vi.mock('../../_lib/rate-limit.js', () => ({
  consume: async () => ({
    allowed: state.rateAllowed,
    limit: 5,
    remaining: state.rateAllowed ? 4 : 0,
    retryAfterMs: state.rateAllowed ? 0 : 60_000,
  }),
}))

import handler from '../claims.ts'

function mockRes() {
  const headers = new Map<string, string>()
  return {
    statusCode: 200,
    body: null as unknown,
    setHeader: (k: string, v: string) => headers.set(k, v),
    status: function (code: number) {
      this.statusCode = code
      return this
    },
    json: function (body: unknown) {
      this.body = body
      return this
    },
    end: function () {
      return this
    },
    headers,
  }
}

describe('POST /api/venues/claims', () => {
  beforeEach(() => {
    state.sessionEmail = 'personal@gmail.com'
    state.rateAllowed = true
    state.rpcCalls.length = 0
  })

  it('rejects short evidence', async () => {
    const res = mockRes()
    await handler(
      {
        method: 'POST',
        headers: {},
        body: { venueId: 'venue-1', evidence: 'hi' },
      } as never,
      res as never,
    )
    expect(res.statusCode).toBe(400)
  })

  it('enforces rate limit on claim submission', async () => {
    state.rateAllowed = false
    const res = mockRes()
    await handler(
      {
        method: 'POST',
        headers: {},
        body: { venueId: 'venue-1', evidence: 'I am the general manager' },
      } as never,
      res as never,
    )
    expect(res.statusCode).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('60')
  })

  it('accepts a pending claim without work email', async () => {
    const res = mockRes()
    await handler(
      {
        method: 'POST',
        headers: {},
        body: { venueId: 'venue-1', evidence: 'I am the general manager' },
      } as never,
      res as never,
    )
    expect(res.statusCode).toBe(201)
    expect(state.rpcCalls).toEqual([])
  })

  it('issues a 30-minute hashed single-use token when work email differs from session email', async () => {
    const res = mockRes()
    await handler(
      {
        method: 'POST',
        headers: { origin: 'https://pulse.app' },
        body: {
          venueId: 'venue-1',
          evidence: 'I am the general manager at Neumos',
          workEmail: 'ops@neumos.com',
        },
      } as never,
      res as never,
    )
    expect(res.statusCode).toBe(201)
    expect(state.rpcCalls).toHaveLength(1)
    expect(state.rpcCalls[0].fn).toBe('create_venue_claim_verification_token')
    expect(state.rpcCalls[0].args).toMatchObject({
      p_claim_id: 'claim-1',
      p_work_email: 'ops@neumos.com',
      p_ttl_minutes: 30,
    })
    expect(typeof state.rpcCalls[0].args.p_token_hash).toBe('string')
    expect((state.rpcCalls[0].args.p_token_hash as string).length).toBe(64)
    expect(res.body).toMatchObject({
      data: {
        emailVerification: {
          required: true,
          expiresInMinutes: 30,
        },
      },
    })
  })

  it('immediately verifies via domain RPC when work email already matches session email', async () => {
    state.sessionEmail = 'ops@neumos.com'
    const res = mockRes()
    await handler(
      {
        method: 'POST',
        headers: {},
        body: {
          venueId: 'venue-1',
          evidence: 'I am the general manager at Neumos',
          workEmail: 'ops@neumos.com',
        },
      } as never,
      res as never,
    )
    expect(res.statusCode).toBe(201)
    expect(state.rpcCalls).toEqual([
      { fn: 'try_verify_venue_claim_by_email_domain', args: { p_claim_id: 'claim-1' } },
    ])
    expect(res.body).toMatchObject({
      data: {
        claim: { status: 'verified' },
        emailVerification: { required: false },
      },
    })
  })
})

describe('GET /api/venues/claims', () => {
  it('lists the caller claims', async () => {
    const res = mockRes()
    await handler({ method: 'GET', headers: {}, query: {} } as never, res as never)
    expect(res.statusCode).toBe(200)
  })
})
