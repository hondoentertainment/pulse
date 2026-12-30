import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { ResponseLike } from '../_shared.js'
import { getStore, resetStore } from '../_store.js'
import { verifySupabaseJwt } from '../../_lib/auth.js'

const { createConnectTransferMock } = vi.hoisted(() => ({
  createConnectTransferMock: vi.fn(),
}))

vi.mock('../../_lib/stripe.js', () => ({
  createConnectTransfer: createConnectTransferMock,
}))
vi.mock('../../_lib/stripe.ts', () => ({
  createConnectTransfer: createConnectTransferMock,
}))
vi.mock('../../_lib/stripe', () => ({
  createConnectTransfer: createConnectTransferMock,
}))

import creatorVerificationHandler from '../../admin/creator-verification.js'
import payoutRunHandler from '../payout-run.js'
import applyHandler from '../apply.js'
import meHandler from '../me.js'
import referralCodesHandler from '../referral-codes.js'
import applyReferralHandler from '../apply-referral.js'

const b64url = (obj: unknown) =>
  Buffer.from(JSON.stringify(obj), 'utf8')
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')

const unsignedAdminToken = `${b64url({ alg: 'none' })}.${b64url({
  sub: 'unverified-admin-test',
  app_metadata: { role: 'admin' },
})}.`

const unsignedVictimToken = `${b64url({ alg: 'none' })}.${b64url({
  sub: 'victim-creator-001',
})}.`

const expiredToken = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({
  sub: 'expired-user',
  exp: Math.floor(Date.now() / 1000) - 3600,
})}.fake-sig`

const tamperedToken = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({
  sub: 'attacker',
  app_metadata: { role: 'admin' },
})}.tampered-signature`

const VALID_CREATOR_TOKEN = 'valid-creator-supabase-jwt'
const VALID_OTHER_USER_TOKEN = 'valid-other-user-supabase-jwt'
const VALID_ADMIN_METADATA_TOKEN = 'valid-admin-metadata-supabase-jwt'
const VALID_ADMIN_EMAIL_TOKEN = 'valid-admin-email-supabase-jwt'

function makeResponse() {
  const state: { status: number; body: unknown; headers: Record<string, string> } = {
    status: 0,
    body: undefined,
    headers: {},
  }
  const res: ResponseLike = {
    status(code: number) {
      state.status = code
      return res
    },
    setHeader(name: string, value: string) {
      state.headers[name.toLowerCase()] = value
    },
    json(payload: unknown) {
      state.body = payload
    },
    end() {
      /* no-op */
    },
  }
  return { res, state }
}

function seedStore() {
  const store = getStore()
  const now = new Date().toISOString()

  store.profiles.set('victim-creator-001', {
    user_id: 'victim-creator-001',
    handle: 'victim_creator',
    tier: 'creator',
    verified_at: null,
    bio: 'Original bio',
    niche: 'nightlife',
    follower_count_cache: 1200,
    total_earnings_cents: 5000,
    payout_account_id: 'acct_victim_001',
    created_at: now,
    updated_at: now,
  })

  store.verifications.set('ver_pending_001', {
    id: 'ver_pending_001',
    user_id: 'victim-creator-001',
    submitted_social_links: ['https://instagram.com/victim_creator'],
    submitted_content_samples: ['https://example.com/sample1'],
    review_status: 'pending',
    reviewed_by_user_id: null,
    review_note: null,
    created_at: now,
    updated_at: now,
  })

  store.codes.set('VICTIM1', {
    code: 'VICTIM1',
    creator_user_id: 'victim-creator-001',
    venue_id: null,
    discount_cents: 500,
    valid_from: now,
    valid_to: null,
    max_uses: 100,
    uses_count: 1,
    is_active: true,
    created_at: now,
  })

  store.attributions.set('attr_held_001', {
    id: 'attr_held_001',
    code: 'VICTIM1',
    referred_user_id: 'buyer-001',
    attributed_ticket_id: 'tkt_001',
    attributed_reservation_id: null,
    commission_cents: 5000,
    status: 'held',
    created_at: now,
    resolved_at: now,
  })
}

function mockSupabaseAuthFetch() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    if (!url.endsWith('/auth/v1/user')) {
      throw new Error(`Unexpected fetch URL: ${url}`)
    }
    const headers = (init?.headers ?? {}) as Record<string, string>
    const authHeader = headers.Authorization ?? headers.authorization ?? ''

    if (authHeader === `Bearer ${VALID_CREATOR_TOKEN}`) {
      return new Response(
        JSON.stringify({
          id: 'victim-creator-001',
          email: 'creator@pulse.test',
          role: 'authenticated',
          app_metadata: { role: 'user' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }

    if (authHeader === `Bearer ${VALID_OTHER_USER_TOKEN}`) {
      return new Response(
        JSON.stringify({
          id: 'other-user-002',
          email: 'other@pulse.test',
          role: 'authenticated',
          app_metadata: { role: 'user' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }

    if (authHeader === `Bearer ${VALID_ADMIN_METADATA_TOKEN}`) {
      return new Response(
        JSON.stringify({
          id: 'admin-meta-001',
          email: 'ops@pulse.test',
          role: 'authenticated',
          app_metadata: { role: 'admin' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }

    if (authHeader === `Bearer ${VALID_ADMIN_EMAIL_TOKEN}`) {
      return new Response(
        JSON.stringify({
          id: 'admin-email-001',
          email: 'allowlisted-admin@pulse.test',
          role: 'authenticated',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }

    // All unsigned, expired, tampered, or unknown tokens are rejected by Supabase Auth
    return new Response(JSON.stringify({ error: 'invalid_jwt' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    })
  })
}

const savedEnv: Record<string, string | undefined> = {}

function saveAndSetEnv() {
  for (const key of [
    'SUPABASE_URL',
    'SUPABASE_ANON_KEY',
    'VITE_SUPABASE_URL',
    'VITE_SUPABASE_ANON_KEY',
    'SUPABASE_ADMIN_EMAILS',
  ]) {
    savedEnv[key] = process.env[key]
  }
  process.env.SUPABASE_URL = 'https://example.supabase.co'
  process.env.SUPABASE_ANON_KEY = 'test-anon-key'
  delete process.env.VITE_SUPABASE_URL
  delete process.env.VITE_SUPABASE_ANON_KEY
  process.env.SUPABASE_ADMIN_EMAILS = 'allowlisted-admin@pulse.test'
}

function restoreEnv() {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

describe('Creator and Admin JWT verification with Supabase Auth', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    resetStore()
    globalThis.__creatorRateLimitStore = undefined
    seedStore()
    saveAndSetEnv()
    createConnectTransferMock.mockReset()
    createConnectTransferMock.mockResolvedValue({ id: 'tr_test_123' })
    fetchSpy = mockSupabaseAuthFetch()
  })

  afterEach(() => {
    fetchSpy.mockRestore()
    restoreEnv()
    resetStore()
    globalThis.__creatorRateLimitStore = undefined
  })

  describe('verifySupabaseJwt admin eligibility and fail-closed checks', () => {
    it('recognizes server-verified app_metadata.role === admin', async () => {
      const result = await verifySupabaseJwt({
        headers: { authorization: `Bearer ${VALID_ADMIN_METADATA_TOKEN}` },
      })
      expect(result.ok).toBe(true)
      expect(result.user?.id).toBe('admin-meta-001')
      expect(result.user?.isAdmin).toBe(true)
      expect(result.user?.role).toBe('admin')
    })

    it('recognizes SUPABASE_ADMIN_EMAILS allowlist', async () => {
      const result = await verifySupabaseJwt({
        headers: { authorization: `Bearer ${VALID_ADMIN_EMAIL_TOKEN}` },
      })
      expect(result.ok).toBe(true)
      expect(result.user?.id).toBe('admin-email-001')
      expect(result.user?.isAdmin).toBe(true)
    })

    it('marks regular authenticated user as non-admin', async () => {
      const result = await verifySupabaseJwt({
        headers: { authorization: `Bearer ${VALID_CREATOR_TOKEN}` },
      })
      expect(result.ok).toBe(true)
      expect(result.user?.id).toBe('victim-creator-001')
      expect(result.user?.isAdmin).toBe(false)
    })

    it('fails closed when SUPABASE_URL or SUPABASE_ANON_KEY is missing', async () => {
      delete process.env.SUPABASE_URL
      const r1 = await verifySupabaseJwt({
        headers: { authorization: `Bearer ${VALID_ADMIN_METADATA_TOKEN}` },
      })
      expect(r1.ok).toBe(false)

      process.env.SUPABASE_URL = 'https://example.supabase.co'
      delete process.env.SUPABASE_ANON_KEY
      const r2 = await verifySupabaseJwt({
        headers: { authorization: `Bearer ${VALID_ADMIN_METADATA_TOKEN}` },
      })
      expect(r2.ok).toBe(false)
      expect(fetchSpy).not.toHaveBeenCalled()
    })
  })

  describe('Unsigned, malformed, tampered, expired, and missing tokens return HTTP 401 with zero mutations', () => {
    it('blocks unsigned alg=none admin token on POST api/admin/creator-verification without mutating store', async () => {
      const { res, state } = makeResponse()
      await creatorVerificationHandler(
        {
          method: 'POST',
          headers: { authorization: `Bearer ${unsignedAdminToken}` },
          body: { request_id: 'ver_pending_001', action: 'approve', tier: 'elite' },
        },
        res
      )

      expect(state.status).toBe(401)
      const store = getStore()
      expect(store.verifications.get('ver_pending_001')?.review_status).toBe('pending')
      expect(store.profiles.get('victim-creator-001')?.tier).toBe('creator')
    })

    it('blocks unsigned alg=none admin token on POST api/creators/payout-run without mutating store or calling Stripe', async () => {
      const { res, state } = makeResponse()
      await payoutRunHandler(
        {
          method: 'POST',
          headers: { authorization: `Bearer ${unsignedAdminToken}` },
          body: {},
        },
        res
      )

      expect(state.status).toBe(401)
      expect(getStore().payouts.size).toBe(0)
      expect(createConnectTransferMock).not.toHaveBeenCalled()
    })

    it('blocks unsigned alg=none victim token on GET api/creators/me and discloses no victim profile', async () => {
      const { res, state } = makeResponse()
      await meHandler(
        {
          method: 'GET',
          headers: { authorization: `Bearer ${unsignedVictimToken}` },
        },
        res
      )

      expect(state.status).toBe(401)
      expect(state.body).toEqual({ error: 'Unauthorized' })
    })

    const badTokens: Array<[string, string | undefined]> = [
      ['unsigned alg=none', `Bearer ${unsignedVictimToken}`],
      ['malformed', 'Bearer not-a-jwt'],
      ['tampered signature', `Bearer ${tamperedToken}`],
      ['expired token', `Bearer ${expiredToken}`],
      ['missing header', undefined],
    ]

    it.each(badTokens)(
      'rejects %s token with HTTP 401 across all six handlers with zero mutations',
      async (_label, authHeader) => {
        const headers: Record<string, string> = authHeader ? { authorization: authHeader } : {}

        const r1 = makeResponse()
        await creatorVerificationHandler(
          {
            method: 'POST',
            headers,
            body: { request_id: 'ver_pending_001', action: 'approve', tier: 'elite' },
          },
          r1.res
        )
        expect(r1.state.status).toBe(401)

        const r2 = makeResponse()
        await payoutRunHandler({ method: 'POST', headers, body: {} }, r2.res)
        expect(r2.state.status).toBe(401)

        const r3 = makeResponse()
        await applyHandler(
          {
            method: 'POST',
            headers,
            body: {
              handle: 'attacker',
              social_links: ['https://example.com'],
              content_samples: [],
            },
          },
          r3.res
        )
        expect(r3.state.status).toBe(401)

        const r4 = makeResponse()
        await meHandler({ method: 'GET', headers }, r4.res)
        expect(r4.state.status).toBe(401)

        const r5 = makeResponse()
        await referralCodesHandler({ method: 'POST', headers, body: {} }, r5.res)
        expect(r5.state.status).toBe(401)

        const r6 = makeResponse()
        await applyReferralHandler(
          { method: 'POST', headers, body: { code: 'VICTIM1' } },
          r6.res
        )
        expect(r6.state.status).toBe(401)

        // Verify zero state mutations and no Stripe calls
        const store = getStore()
        expect(store.verifications.size).toBe(1)
        expect(store.verifications.get('ver_pending_001')?.review_status).toBe('pending')
        expect(store.profiles.size).toBe(1)
        expect(store.profiles.get('victim-creator-001')?.tier).toBe('creator')
        expect(store.payouts.size).toBe(0)
        expect(store.codes.size).toBe(1)
        expect(store.codes.get('VICTIM1')?.uses_count).toBe(1)
        expect(store.attributions.size).toBe(1)
        expect(createConnectTransferMock).not.toHaveBeenCalled()
      }
    )

    it('fails closed with HTTP 401 on all six handlers when Supabase env vars are missing', async () => {
      delete process.env.SUPABASE_URL
      delete process.env.SUPABASE_ANON_KEY

      const headers = { authorization: `Bearer ${unsignedAdminToken}` }
      const calls: Array<Promise<{ state: { status: number } }>> = [
        (async () => {
          const r = makeResponse()
          await creatorVerificationHandler(
            { method: 'POST', headers, body: { request_id: 'ver_pending_001', action: 'approve' } },
            r.res
          )
          return r
        })(),
        (async () => {
          const r = makeResponse()
          await payoutRunHandler({ method: 'POST', headers, body: {} }, r.res)
          return r
        })(),
        (async () => {
          const r = makeResponse()
          await applyHandler(
            {
              method: 'POST',
              headers,
              body: { handle: 'test', social_links: ['https://x.test'], content_samples: [] },
            },
            r.res
          )
          return r
        })(),
        (async () => {
          const r = makeResponse()
          await meHandler({ method: 'GET', headers }, r.res)
          return r
        })(),
        (async () => {
          const r = makeResponse()
          await referralCodesHandler({ method: 'GET', headers }, r.res)
          return r
        })(),
        (async () => {
          const r = makeResponse()
          await applyReferralHandler({ method: 'POST', headers, body: { code: 'VICTIM1' } }, r.res)
          return r
        })(),
      ]

      const results = await Promise.all(calls)
      for (const r of results) {
        expect(r.state.status).toBe(401)
      }
      expect(fetchSpy).not.toHaveBeenCalled()
      expect(getStore().payouts.size).toBe(0)
      expect(getStore().verifications.get('ver_pending_001')?.review_status).toBe('pending')
    })
  })

  describe('Non-admin authenticated tokens receive HTTP 403 on admin routes', () => {
    it('returns 403 on api/admin/creator-verification for authenticated non-admin', async () => {
      const { res, state } = makeResponse()
      await creatorVerificationHandler(
        {
          method: 'POST',
          headers: { authorization: `Bearer ${VALID_CREATOR_TOKEN}` },
          body: { request_id: 'ver_pending_001', action: 'approve', tier: 'elite' },
        },
        res
      )

      expect(state.status).toBe(403)
      expect(getStore().verifications.get('ver_pending_001')?.review_status).toBe('pending')
      expect(getStore().profiles.get('victim-creator-001')?.tier).toBe('creator')
    })

    it('returns 403 on api/creators/payout-run for authenticated non-admin', async () => {
      const { res, state } = makeResponse()
      await payoutRunHandler(
        {
          method: 'POST',
          headers: { authorization: `Bearer ${VALID_CREATOR_TOKEN}` },
          body: {},
        },
        res
      )

      expect(state.status).toBe(403)
      expect(getStore().payouts.size).toBe(0)
      expect(createConnectTransferMock).not.toHaveBeenCalled()
    })
  })

  describe('Valid creator and admin flows succeed with verified Supabase identities', () => {
    it('allows verified creator to access GET /api/creators/me', async () => {
      const { res, state } = makeResponse()
      await meHandler(
        {
          method: 'GET',
          headers: { authorization: `Bearer ${VALID_CREATOR_TOKEN}` },
        },
        res
      )

      expect(state.status).toBe(200)
      const body = state.body as { data: { profile: { user_id: string }; stats: { held_cents: number } } }
      expect(body.data.profile.user_id).toBe('victim-creator-001')
      expect(body.data.stats.held_cents).toBe(5000)
    })

    it('allows verified user to submit POST /api/creators/apply', async () => {
      const { res, state } = makeResponse()
      await applyHandler(
        {
          method: 'POST',
          headers: { authorization: `Bearer ${VALID_OTHER_USER_TOKEN}` },
          body: {
            handle: 'new_creator',
            social_links: ['https://instagram.com/new_creator'],
            content_samples: ['https://example.com/post'],
          },
        },
        res
      )

      expect(state.status).toBe(201)
      expect(getStore().profiles.get('other-user-002')?.handle).toBe('new_creator')
    })

    it('allows verified creator to create, list, and deactivate referral codes', async () => {
      const headers = { authorization: `Bearer ${VALID_CREATOR_TOKEN}` }

      const createRes = makeResponse()
      await referralCodesHandler({ method: 'POST', headers, body: { discount_cents: 300 } }, createRes.res)
      expect(createRes.state.status).toBe(201)
      const createdCode = (createRes.state.body as { data: { code: string } }).data.code

      const listRes = makeResponse()
      await referralCodesHandler({ method: 'GET', headers }, listRes.res)
      expect(listRes.state.status).toBe(200)
      expect((listRes.state.body as { data: Array<{ code: string }> }).data.some((c) => c.code === createdCode)).toBe(true)

      const delRes = makeResponse()
      await referralCodesHandler({ method: 'DELETE', headers, query: { code: createdCode } }, delRes.res)
      expect(delRes.state.status).toBe(200)
      expect(getStore().codes.get(createdCode)?.is_active).toBe(false)
    })

    it('allows verified user to apply another creator referral code', async () => {
      const { res, state } = makeResponse()
      await applyReferralHandler(
        {
          method: 'POST',
          headers: { authorization: `Bearer ${VALID_OTHER_USER_TOKEN}` },
          body: { code: 'VICTIM1' },
        },
        res
      )

      expect(state.status).toBe(201)
      const body = state.body as { data: { referred_user_id: string; code: string } }
      expect(body.data.referred_user_id).toBe('other-user-002')
      expect(body.data.code).toBe('VICTIM1')
    })

    it('allows server-verified app_metadata admin to approve creator verification', async () => {
      const { res, state } = makeResponse()
      await creatorVerificationHandler(
        {
          method: 'POST',
          headers: { authorization: `Bearer ${VALID_ADMIN_METADATA_TOKEN}` },
          body: { request_id: 'ver_pending_001', action: 'approve', tier: 'elite' },
        },
        res
      )

      expect(state.status).toBe(200)
      expect(getStore().verifications.get('ver_pending_001')?.review_status).toBe('approved')
      expect(getStore().verifications.get('ver_pending_001')?.reviewed_by_user_id).toBe('admin-meta-001')
      expect(getStore().profiles.get('victim-creator-001')?.tier).toBe('elite')
    })

    it('allows SUPABASE_ADMIN_EMAILS allowlisted admin to run payouts', async () => {
      const { res, state } = makeResponse()
      await payoutRunHandler(
        {
          method: 'POST',
          headers: { authorization: `Bearer ${VALID_ADMIN_EMAIL_TOKEN}` },
          body: {},
        },
        res
      )

      expect(state.status).toBe(200)
      expect(getStore().payouts.size).toBe(1)
      expect(createConnectTransferMock).toHaveBeenCalledTimes(1)
    })
  })
})
