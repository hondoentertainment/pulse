import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hashVerificationToken } from '../../_lib/claim-email.js'

const state = vi.hoisted(() => ({
  rateAllowed: true,
  rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  confirmResult: {
    data: {
      id: 'claim-1',
      venue_id: 'venue-1',
      user_id: 'user-1',
      status: 'verified',
      work_email: 'ops@neumos.com',
      work_email_confirmed_at: '2026-09-12T00:00:00.000Z',
    },
    error: null as { message: string; code?: string } | null,
  },
  pendingClaim: {
    id: 'claim-1',
    venue_id: 'venue-1',
    user_id: 'user-1',
    status: 'pending',
    work_email: 'ops@neumos.com',
    work_email_confirmed_at: null,
  },
}))

vi.mock('../../_lib/supabase-server.js', () => ({
  createUserClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            single: async () => ({ data: state.pendingClaim, error: null }),
          }),
        }),
      }),
    }),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args })
      if (fn === 'confirm_venue_claim_email_token') {
        return state.confirmResult
      }
      if (fn === 'create_venue_claim_verification_token') {
        return { data: { id: 'tok-2' }, error: null }
      }
      return { data: null, error: null }
    },
  }),
}))

vi.mock('../../_lib/auth.js', () => ({
  requireAuth: () => ({
    ok: true,
    context: { userId: 'user-1', token: 'tok', claims: { sub: 'user-1' } },
  }),
}))

vi.mock('../../_lib/rate-limit.js', () => ({
  consume: async (_token: string, bucket: string) => {
    state.rpcCalls.push({ fn: `rate_limit:${bucket}`, args: {} })
    return {
      allowed: state.rateAllowed,
      limit: 5,
      remaining: state.rateAllowed ? 4 : 0,
      retryAfterMs: state.rateAllowed ? 0 : 120_000,
    }
  },
}))

import handler from '../claim-verify.ts'

function mockRes() {
  const headers = new Map<string, string>()
  return {
    statusCode: 200,
    body: null as unknown,
    setHeader: (k: string, v: string) => headers.set(k, v),
    status(code: number) {
      this.statusCode = code
      return this
    },
    json(body: unknown) {
      this.body = body
      return this
    },
    end() {
      return this
    },
    headers,
  }
}

describe('POST /api/venues/claim-verify', () => {
  beforeEach(() => {
    state.rateAllowed = true
    state.rpcCalls.length = 0
    state.confirmResult = {
      data: {
        id: 'claim-1',
        venue_id: 'venue-1',
        user_id: 'user-1',
        status: 'verified',
        work_email: 'ops@neumos.com',
        work_email_confirmed_at: '2026-09-12T00:00:00.000Z',
      },
      error: null,
    }
  })

  it('hashes the raw token and confirms against the caller session', async () => {
    const rawToken = 'example-single-use-verification-token-123456'
    const res = mockRes()
    await handler(
      {
        method: 'POST',
        headers: {},
        body: { action: 'confirm', token: rawToken },
      } as never,
      res as never,
    )
    expect(res.statusCode).toBe(200)
    expect(state.rpcCalls).toEqual([
      {
        fn: 'confirm_venue_claim_email_token',
        args: { p_token_hash: hashVerificationToken(rawToken) },
      },
    ])
    expect(res.body).toMatchObject({
      data: { claim: { id: 'claim-1', status: 'verified' } },
    })
  })

  it('returns 403 when token belongs to a different account', async () => {
    state.confirmResult = {
      data: null as never,
      error: { message: 'This verification link belongs to a different account', code: '42501' },
    }
    const res = mockRes()
    await handler(
      {
        method: 'POST',
        headers: {},
        body: { action: 'confirm', token: 'wrong-user-token-1234567890' },
      } as never,
      res as never,
    )
    expect(res.statusCode).toBe(403)
  })

  it('rate-limits resend requests and issues a fresh 30-minute token', async () => {
    const res = mockRes()
    await handler(
      {
        method: 'POST',
        headers: { origin: 'https://pulse.app' },
        body: { action: 'resend', claimId: 'claim-1' },
      } as never,
      res as never,
    )
    expect(res.statusCode).toBe(200)
    expect(state.rpcCalls[0].fn).toBe('rate_limit:venue_claim_resend')
    expect(state.rpcCalls[1].fn).toBe('create_venue_claim_verification_token')
    expect(state.rpcCalls[1].args).toMatchObject({
      p_claim_id: 'claim-1',
      p_work_email: 'ops@neumos.com',
      p_ttl_minutes: 30,
    })
  })

  it('returns 429 when resend rate limit is exceeded', async () => {
    state.rateAllowed = false
    const res = mockRes()
    await handler(
      {
        method: 'POST',
        headers: {},
        body: { action: 'resend', claimId: 'claim-1' },
      } as never,
      res as never,
    )
    expect(res.statusCode).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('120')
  })
})
