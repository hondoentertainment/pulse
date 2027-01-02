import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestLike, ResponseLike } from '../creators/_shared'

const { createUserClientMock, createAdminClientMock } = vi.hoisted(() => ({
  createUserClientMock: vi.fn(),
  createAdminClientMock: vi.fn(),
}))

vi.mock('../_lib/supabase-server.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../_lib/supabase-server')>()
  return {
    ...actual,
    createUserClient: (...args: unknown[]) => createUserClientMock(...args),
    createAdminClient: () => createAdminClientMock(),
  }
})

import applyHandler from '../creators/apply'
import meHandler from '../creators/me'
import referralCodesHandler from '../creators/referral-codes'
import applyReferralHandler from '../creators/apply-referral'
import attributePurchaseHandler from '../creators/attribute-purchase'
import payoutRunHandler from '../creators/payout-run'
import adminVerificationHandler from '../admin/creator-verification'

type CapturedResponse = {
  statusCode: number
  headers: Record<string, string>
  body: unknown
  ended: boolean
}

function invoke(
  fn: (req: RequestLike, res: ResponseLike) => Promise<void> | void,
  req: RequestLike,
): Promise<CapturedResponse> {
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
  return Promise.resolve(fn(req, res)).then(() => state)
}

function makeJwt(sub: string, role?: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(
    JSON.stringify({
      sub,
      exp: Math.floor(Date.now() / 1000) + 3600,
      ...(role ? { app_metadata: { role } } : {}),
    }),
  ).toString('base64url')
  return `${header}.${payload}.sig`
}

type TableRow = Record<string, unknown>

/**
 * Lightweight mock Supabase database shared across simulated serverless
 * instance restarts. Every handler invocation receives a brand-new client
 * instance pointing at this external DB state.
 */
function createMockSupabaseDb() {
  let seq = 1
  const tables: Record<string, TableRow[]> = {
    creator_profiles: [],
    referral_codes: [],
    referral_attributions: [],
    creator_payouts: [],
    creator_verification_requests: [],
  }

  function buildClient() {
    return {
      from(table: string) {
        const rows = tables[table]
        if (!rows) throw new Error(`Unknown table: ${table}`)

        const makeQuery = (
          mode: 'select' | 'insert' | 'update',
          payload?: TableRow,
        ) => {
          const filters: Array<(row: TableRow) => boolean> = []
          let orderCol: string | null = null
          let orderAsc = true

          const applyFilters = () => {
            let result = rows.filter((r) => filters.every((f) => f(r)))
            if (orderCol) {
              const col = orderCol
              result = [...result].sort((a, b) => {
                const av = String(a[col] ?? '')
                const bv = String(b[col] ?? '')
                return orderAsc ? av.localeCompare(bv) : bv.localeCompare(av)
              })
            }
            return result
          }

          const execute = () => {
            const nowIso = new Date().toISOString()
            if (mode === 'insert' && payload) {
              const next: TableRow = {
                ...(table !== 'creator_profiles' && table !== 'referral_codes'
                  ? { id: `00000000-0000-4000-8000-${String(seq++).padStart(12, '0')}` }
                  : {}),
                created_at: nowIso,
                ...(table === 'creator_profiles'
                  ? {
                      verified_at: null,
                      follower_count_cache: 0,
                      total_earnings_cents: 0,
                      payout_account_id: null,
                      updated_at: nowIso,
                    }
                  : {}),
                ...(table === 'creator_verification_requests'
                  ? {
                      reviewed_by_user_id: null,
                      review_note: null,
                      updated_at: nowIso,
                    }
                  : {}),
                ...(table === 'referral_attributions'
                  ? { resolved_at: null }
                  : {}),
                ...payload,
              }
              rows.push(next)
              return [next]
            }

            if (mode === 'update' && payload) {
              const matched = applyFilters()
              for (const row of matched) {
                Object.assign(row, payload)
              }
              return matched
            }

            return applyFilters()
          }

          const builder = {
            select() {
              return builder
            },
            eq(col: string, val: unknown) {
              filters.push((r) => r[col] === val)
              return builder
            },
            in(col: string, vals: unknown[]) {
              filters.push((r) => vals.includes(r[col]))
              return builder
            },
            order(col: string, opts?: { ascending?: boolean }) {
              orderCol = col
              orderAsc = opts?.ascending ?? true
              return builder
            },
            maybeSingle: async () => {
              const matched = execute()
              return { data: matched[0] ? { ...matched[0] } : null, error: null }
            },
            single: async () => {
              const matched = execute()
              return { data: matched[0] ? { ...matched[0] } : null, error: null }
            },
            then(
              resolve: (v: { data: TableRow[]; error: null }) => unknown,
              reject?: (e: unknown) => unknown,
            ) {
              return Promise.resolve({ data: execute().map((r) => ({ ...r })), error: null }).then(
                resolve,
                reject,
              )
            },
          }
          return builder
        }

        return {
          select: () => makeQuery('select'),
          insert: (payload: TableRow) => makeQuery('insert', payload),
          update: (payload: TableRow) => makeQuery('update', payload),
        }
      },
    }
  }

  return { tables, buildClient }
}

const ENV_KEYS = [
  'SUPABASE_URL',
  'VITE_SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'VITE_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
] as const

describe('creator economy and admin verification endpoints backed by Supabase', () => {
  const prevEnv: Record<string, string | undefined> = {}

  beforeEach(() => {
    for (const k of ENV_KEYS) prevEnv[k] = process.env[k]
    process.env.SUPABASE_URL = 'https://live-project.supabase.co'
    process.env.SUPABASE_ANON_KEY = 'anon-key-123'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret'
    createUserClientMock.mockReset()
    createAdminClientMock.mockReset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    for (const k of ENV_KEYS) {
      if (prevEnv[k] === undefined) delete process.env[k]
      else process.env[k] = prevEnv[k]
    }
  })

  it('persists full creator lifecycle across simulated serverless instance restarts', async () => {
    const db = createMockSupabaseDb()
    // Fresh client object on every call to simulate stateless serverless instances.
    createUserClientMock.mockImplementation(() => db.buildClient())
    createAdminClientMock.mockImplementation(() => db.buildClient())

    const creatorId = 'creator-user-1'
    const buyerId = 'buyer-user-1'
    const adminId = 'admin-user-1'
    const creatorJwt = makeJwt(creatorId)
    const buyerJwt = makeJwt(buyerId)
    const adminJwt = makeJwt(adminId, 'admin')

    // 1. Creator applies for verification
    const applyRes = await invoke(applyHandler, {
      method: 'POST',
      headers: { authorization: `Bearer ${creatorJwt}` },
      body: {
        handle: 'dj_seattle',
        bio: 'Nightlife curator',
        niche: 'clubs',
        social_links: ['https://instagram.com/dj_seattle'],
        content_samples: ['https://pulse.app/v/1'],
      },
    })
    expect(applyRes.statusCode).toBe(201)
    const verificationId = (applyRes.body as { data: { id: string } }).data.id
    expect(db.tables.creator_profiles).toHaveLength(1)
    expect(db.tables.creator_verification_requests).toHaveLength(1)

    // 2. Admin approves verification
    const verifyRes = await invoke(adminVerificationHandler, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}` },
      body: {
        request_id: verificationId,
        action: 'approve',
        tier: 'verified',
        note: 'Looks great',
      },
    })
    expect(verifyRes.statusCode).toBe(200)
    expect((verifyRes.body as { data: { review_status: string } }).data.review_status).toBe('approved')
    expect(db.tables.creator_profiles[0].tier).toBe('verified')

    // 3. Creator creates a referral code and lists it
    const createCodeRes = await invoke(referralCodesHandler, {
      method: 'POST',
      headers: { authorization: `Bearer ${creatorJwt}` },
      body: { discount_cents: 500, max_uses: 10 },
    })
    expect(createCodeRes.statusCode).toBe(201)
    const code = (createCodeRes.body as { data: { code: string } }).data.code

    const listCodesRes = await invoke(referralCodesHandler, {
      method: 'GET',
      headers: { authorization: `Bearer ${creatorJwt}` },
    })
    expect(listCodesRes.statusCode).toBe(200)
    expect((listCodesRes.body as { data: Array<{ code: string }> }).data).toHaveLength(1)

    // 4. Buyer applies referral code (idempotent on second call)
    const applyRefRes = await invoke(applyReferralHandler, {
      method: 'POST',
      headers: { authorization: `Bearer ${buyerJwt}` },
      body: { code },
    })
    expect(applyRefRes.statusCode).toBe(201)

    const applyRefDupRes = await invoke(applyReferralHandler, {
      method: 'POST',
      headers: { authorization: `Bearer ${buyerJwt}` },
      body: { code },
    })
    expect(applyRefDupRes.statusCode).toBe(200)

    // 5. Purchase is attributed via service-role endpoint ($300 ticket => $30 commission)
    const attrRes = await invoke(attributePurchaseHandler, {
      method: 'POST',
      headers: { 'x-service-role-key': 'service-role-secret' },
      body: {
        buyer_user_id: buyerId,
        ticket_id: 'ticket-uuid-1',
        price_cents: 30000,
      },
    })
    expect(attrRes.statusCode).toBe(200)
    const attrData = (attrRes.body as { data: { status: string; commission_cents: number } }).data
    expect(attrData.status).toBe('held')
    expect(attrData.commission_cents).toBe(3000)

    // 6. Creator fetches /api/creators/me and sees persisted verified status + earnings
    const meRes = await invoke(meHandler, {
      method: 'GET',
      headers: { authorization: `Bearer ${creatorJwt}` },
    })
    expect(meRes.statusCode).toBe(200)
    const meData = (meRes.body as {
      data: {
        profile: { tier: string; total_earnings_cents: number }
        stats: { held_cents: number; lifetime_earnings_cents: number; active_codes: number }
      }
    }).data
    expect(meData.profile.tier).toBe('verified')
    expect(meData.stats.held_cents).toBe(3000)
    expect(meData.stats.lifetime_earnings_cents).toBe(3000)
    expect(meData.stats.active_codes).toBe(1)

    // 7. Admin runs payout-run (dry_run first, then persisted)
    const dryPayoutRes = await invoke(payoutRunHandler, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}` },
      query: { dry_run: '1' },
    })
    expect(dryPayoutRes.statusCode).toBe(200)
    expect(db.tables.creator_payouts).toHaveLength(0)

    const realPayoutRes = await invoke(payoutRunHandler, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}` },
    })
    expect(realPayoutRes.statusCode).toBe(200)
    expect(db.tables.creator_payouts).toHaveLength(1)
    expect(db.tables.creator_payouts[0].net_cents).toBe(3000)

    // Deactivate code via DELETE
    const delCodeRes = await invoke(referralCodesHandler, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${creatorJwt}` },
      query: { code },
    })
    expect(delCodeRes.statusCode).toBe(200)
    expect((delCodeRes.body as { data: { is_active: boolean } }).data.is_active).toBe(false)
  })

  it('returns 503 when Supabase service-role credentials are missing', async () => {
    createAdminClientMock.mockReturnValue(null)

    const res = await invoke(applyHandler, {
      method: 'POST',
      headers: { authorization: `Bearer ${makeJwt('creator-missing-env')}` },
      body: {
        handle: 'no_env_creator',
        social_links: ['https://instagram.com/no_env'],
        content_samples: [],
      },
    })

    expect(res.statusCode).toBe(503)
  })
})
