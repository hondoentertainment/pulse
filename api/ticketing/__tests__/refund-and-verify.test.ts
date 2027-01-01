import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computeHmac } from '../../_lib/ticket-verify'

const { createClientMock, createRefundMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  createRefundMock: vi.fn(),
}))

vi.mock('@supabase/supabase-js', () => ({
  createClient: createClientMock,
}))

vi.mock('../../_lib/rate-limit.js', () => ({
  assertWriteRateLimit: async () => ({
    allowed: true,
    ok: true,
    remaining: 29,
    limit: 30,
    resetMs: 30_000,
    resetAt: Date.now() + 30_000,
  }),
}))

vi.mock('../../_lib/stripe.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/stripe')>('../../_lib/stripe')
  return {
    ...actual,
    createRefund: createRefundMock,
  }
})

import refundHandler from '../refund'
import verifyHandler from '../verify'

function mockRes() {
  const state = { status: 0, body: undefined as unknown }
  return {
    state,
    res: {
      setHeader: () => undefined,
      status(code: number) {
        state.status = code
        return this
      },
      json(payload: unknown) {
        state.body = payload
        return this
      },
      end() {
        return this
      },
    },
  }
}

const TICKET_ID = '11111111-1111-4111-8111-111111111111'
const EVENT_ID = '22222222-2222-4222-8222-222222222222'
const VENUE_ID = '33333333-3333-4333-8333-333333333333'
const STAFF_USER_ID = '44444444-4444-4444-8444-444444444444'
const BUYER_USER_ID = '55555555-5555-4555-8555-555555555555'

beforeEach(() => {
  createClientMock.mockReset()
  createRefundMock.mockReset()
  process.env.SUPABASE_URL = 'https://supa.test'
  process.env.SUPABASE_ANON_KEY = 'anon-key'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key'
  process.env.TICKET_HMAC_SECRET = 'test-hmac-secret'
})

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch
})

describe('POST /api/ticketing/refund RBAC & metadata', () => {
  function mockRefundDeps(staffRole: string | null) {
    const audits: Record<string, unknown>[] = []
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        id: STAFF_USER_ID,
        email: 'staff@venue.com',
        app_metadata: { role: 'user' },
      }),
    })) as unknown as typeof fetch

    createClientMock.mockReturnValue({
      from(table: string) {
        if (table === 'tickets') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: TICKET_ID,
                    user_id: BUYER_USER_ID,
                    event_id: EVENT_ID,
                    status: 'paid',
                    stripe_payment_intent: 'pi_123',
                    price_cents: 2500,
                  },
                }),
              }),
            }),
            update: () => ({
              eq: async () => ({ error: null }),
            }),
          }
        }
        if (table === 'events') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: EVENT_ID,
                    venue_id: VENUE_ID,
                    // Event starts in 2 hours (inside 24h lock window)
                    starts_at: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
                  },
                }),
              }),
            }),
          }
        }
        if (table === 'venue_staff') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: staffRole ? { role: staffRole } : null,
                  }),
                }),
              }),
            }),
          }
        }
        if (table === 'partner_audit_log') {
          return {
            insert: async (row: Record<string, unknown>) => {
              audits.push(row)
              return { error: null }
            },
          }
        }
        throw new Error(`unexpected table: ${table}`)
      },
    })

    return { audits }
  }

  it('returns 403 when door staff attempts force: true refund', async () => {
    mockRefundDeps('door')
    const { res, state } = mockRes()
    await refundHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
        body: { ticket_id: TICKET_ID, force: true },
      },
      res,
    )
    expect(state.status).toBe(403)
    expect(createRefundMock).not.toHaveBeenCalled()
  })

  it('allows manager to force refund, passes Stripe metadata, and writes audit log', async () => {
    const { audits } = mockRefundDeps('manager')
    createRefundMock.mockResolvedValue({ id: 're_123', status: 'succeeded' })

    const { res, state } = mockRes()
    await refundHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
        body: { ticket_id: TICKET_ID, force: true },
      },
      res,
    )

    expect(state.status).toBe(200)
    expect(createRefundMock).toHaveBeenCalledWith('pi_123', 2500, {
      actor_id: STAFF_USER_ID,
      actor_role: 'manager',
      force: 'true',
      ticket_id: TICKET_ID,
    })
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({
      actor_id: STAFF_USER_ID,
      actor_role: 'manager',
      action: 'ticket.refund',
      target_type: 'ticket',
      target_id: TICKET_ID,
      venue_id: VENUE_ID,
    })
  })
})

describe('POST /api/ticketing/verify per-venue RBAC & audit log', () => {
  async function makeQr() {
    const hmac = await computeHmac(TICKET_ID, BUYER_USER_ID, 'test-hmac-secret')
    return `PULSE-TKT:${TICKET_ID}:${BUYER_USER_ID}:${hmac}`
  }

  function mockVerifyDeps(staffRows: Array<{ venue_id: string; user_id: string; role: string }>) {
    const audits: Record<string, unknown>[] = []
    createClientMock.mockReturnValue({
      auth: {
        getUser: async () => ({
          data: {
            user: {
              id: STAFF_USER_ID,
              app_metadata: { role: 'venue_staff' },
            },
          },
          error: null,
        }),
      },
      from(table: string) {
        if (table === 'tickets') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: TICKET_ID,
                    user_id: BUYER_USER_ID,
                    venue_id: VENUE_ID,
                    event_id: EVENT_ID,
                    type: 'general_admission',
                    status: 'paid',
                    scanned_at: null,
                  },
                  error: null,
                }),
              }),
            }),
            update: () => ({
              eq: () => ({
                eq: async () => ({ error: null }),
              }),
            }),
          }
        }
        if (table === 'venue_staff') {
          return {
            select: () => ({
              eq: async () => ({ data: staffRows, error: null }),
            }),
          }
        }
        if (table === 'partner_audit_log') {
          return {
            insert: async (row: Record<string, unknown>) => {
              audits.push(row)
              return { error: null }
            },
          }
        }
        throw new Error(`unexpected table: ${table}`)
      },
    })
    return { audits }
  }

  it('returns 403 for global app_metadata.role=venue_staff without matching venue_staff row', async () => {
    mockVerifyDeps([])
    const qr = await makeQr()
    const { res, state } = mockRes()
    await verifyHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
        body: { ticketQr: qr },
      },
      res,
    )
    expect(state.status).toBe(403)
  })

  it('allows door staff assigned to the ticket venue and writes audit log', async () => {
    const { audits } = mockVerifyDeps([
      { venue_id: VENUE_ID, user_id: STAFF_USER_ID, role: 'door' },
    ])
    const qr = await makeQr()
    const { res, state } = mockRes()
    await verifyHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
        body: { ticketQr: qr },
      },
      res,
    )
    expect(state.status).toBe(200)
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({
      actor_id: STAFF_USER_ID,
      actor_role: 'door',
      action: 'ticket.verify',
      target_type: 'ticket',
      target_id: TICKET_ID,
      venue_id: VENUE_ID,
    })
  })
})
