import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'
import type { RequestLike, ResponseLike } from '../../_lib/http'
import { parseTicketQr, signTicketQr, verifyTicketHmac } from '../../_lib/ticket-verify'

const { createClientMock, retrievePaymentIntentMock, getServiceSupabaseMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  retrievePaymentIntentMock: vi.fn(),
  getServiceSupabaseMock: vi.fn(),
}))

vi.mock('@supabase/supabase-js', () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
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
    retrievePaymentIntent: retrievePaymentIntentMock,
  }
})
vi.mock('../../_lib/stripe', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/stripe')>('../../_lib/stripe')
  return {
    ...actual,
    retrievePaymentIntent: retrievePaymentIntentMock,
  }
})

vi.mock('../../_lib/supabase-server.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/supabase-server')>(
    '../../_lib/supabase-server',
  )
  return {
    ...actual,
    getServiceSupabase: () => getServiceSupabaseMock(),
  }
})
vi.mock('../../_lib/supabase-server', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/supabase-server')>(
    '../../_lib/supabase-server',
  )
  return {
    ...actual,
    getServiceSupabase: () => getServiceSupabaseMock(),
  }
})

import verifyHandler from '../verify'
import cancelHandler from '../cancel'
import confirmHandler from '../confirm'
import transferHandler from '../transfer'
import stripeWebhookHandler from '../../stripe/webhook'

const HMAC_SECRET = 'test_hmac_secret_123'
const TICKET_ID = '22222222-2222-4222-8222-222222222222'
const SENDER_ID = '33333333-3333-4333-8333-333333333333'
const RECIPIENT_ID = '44444444-4444-4444-8444-444444444444'
const EVENT_ID = '55555555-5555-4555-8555-555555555555'
const VENUE_ID = '66666666-6666-4666-8666-666666666666'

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

function mockAuthFetch(userId: string) {
  globalThis.fetch = vi.fn(async (url: string) => {
    if (String(url).includes('/auth/v1/user')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: userId, email: `${userId}@example.com` }),
      } as unknown as Response
    }
    if (String(url).includes('api.stripe.com/v1/payment_intents/')) {
      return { ok: true, status: 200, json: async () => ({ id: 'pi_1', status: 'canceled' }) } as unknown as Response
    }
    throw new Error(`unexpected fetch: ${url}`)
  }) as unknown as typeof fetch
}

beforeEach(() => {
  createClientMock.mockReset()
  retrievePaymentIntentMock.mockReset()
  getServiceSupabaseMock.mockReset()
  process.env.TICKET_HMAC_SECRET = HMAC_SECRET
  process.env.SUPABASE_URL = 'https://supa.test'
  process.env.SUPABASE_ANON_KEY = 'anon'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service'
  process.env.STRIPE_SECRET_KEY = 'sk_test_123'
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_123'
})

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch
  delete process.env.TICKET_HMAC_SECRET
  delete process.env.STRIPE_WEBHOOK_SECRET
})

describe('POST /api/ticketing/confirm', () => {
  it('marks ticket paid and signs a PULSE-TKT QR with TICKET_HMAC_SECRET', async () => {
    mockAuthFetch(SENDER_ID)
    let updatedPayload: Record<string, unknown> | null = null
    createClientMock.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                id: TICKET_ID,
                user_id: SENDER_ID,
                status: 'pending',
                stripe_payment_intent: 'pi_confirm_1',
              },
              error: null,
            }),
          }),
        }),
        update: (payload: Record<string, unknown>) => {
          updatedPayload = payload
          return { eq: async () => ({ error: null }) }
        },
      }),
    })
    retrievePaymentIntentMock.mockResolvedValue({ id: 'pi_confirm_1', status: 'succeeded' })

    const { res, state } = makeResponse()
    await confirmHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
        body: { ticket_id: TICKET_ID, payment_intent_id: 'pi_confirm_1' },
      },
      res,
    )

    expect(state.status).toBe(200)
    const qr = (state.body as { data: { qr_code_secret: string } }).data.qr_code_secret
    const parsed = parseTicketQr(qr)
    expect(parsed).not.toBeNull()
    expect(parsed?.ticketId).toBe(TICKET_ID)
    expect(parsed?.userId).toBe(SENDER_ID)
    expect(await verifyTicketHmac(parsed!, HMAC_SECRET)).toBe(true)
    expect(updatedPayload).toMatchObject({ status: 'paid', qr_code_secret: qr })
  })
})

describe('POST /api/ticketing/transfer + POST /api/ticketing/verify', () => {
  it('rotates qr_code_secret on transfer acceptance so recipient pass verifies and sender pass fails', async () => {
    const senderQr = await signTicketQr(TICKET_ID, SENDER_ID, HMAC_SECRET)
    let storedTicket: {
      id: string
      user_id: string
      venue_id: string
      event_id: string
      ticket_type: string
      status: string
      scanned_at: string | null
      qr_code_secret: string
      transferable_to_user_id: string | null
      transfer_token: string | null
      transferred_at: string | null
    } = {
      id: TICKET_ID,
      user_id: SENDER_ID,
      venue_id: VENUE_ID,
      event_id: EVENT_ID,
      ticket_type: 'vip',
      status: 'paid',
      scanned_at: null,
      qr_code_secret: senderQr,
      transferable_to_user_id: RECIPIENT_ID,
      transfer_token: 'tok_transfer_abc',
      transferred_at: null,
    }

    mockAuthFetch(RECIPIENT_ID)
    createClientMock.mockReturnValue({
      auth: {
        getUser: async () => ({
          data: { user: { id: 'staff_1', app_metadata: { role: 'venue_staff' } } },
          error: null,
        }),
      },
      from: (table: string) => {
        if (table === 'venue_staff') {
          return {
            select: () => ({ eq: async () => ({ data: [], error: null }) }),
          }
        }
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: storedTicket, error: null }),
            }),
          }),
          update: (payload: Record<string, unknown>) => ({
            eq: () => {
              storedTicket = { ...storedTicket, ...payload }
              return {
                eq: async () => ({ error: null }),
                then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
              }
            },
          }),
        }
      },
    })

    // 1. Recipient accepts transfer -> qr_code_secret rotates to recipient
    const acceptRes = makeResponse()
    await transferHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer recipient_tok' },
        body: { action: 'accept', ticket_id: TICKET_ID, transfer_token: 'tok_transfer_abc' },
      },
      acceptRes.res,
    )
    expect(acceptRes.state.status).toBe(200)
    const recipientQr = storedTicket.qr_code_secret
    expect(recipientQr).not.toBe(senderQr)
    expect(storedTicket.user_id).toBe(RECIPIENT_ID)

    // 2. Old sender pass fails verification
    const senderVerify = makeResponse()
    await verifyHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer staff_tok' },
        body: { ticketQr: senderQr },
      },
      senderVerify.res,
    )
    expect(senderVerify.state.status).toBe(403)
    expect(storedTicket.status).toBe('paid')

    // 3. New recipient pass succeeds -> status becomes 'scanned', returns ticketType 'vip'
    const recipientVerify = makeResponse()
    await verifyHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer staff_tok' },
        body: { ticketQr: recipientQr },
      },
      recipientVerify.res,
    )
    expect(recipientVerify.state.status).toBe(200)
    expect((recipientVerify.state.body as { data: { status: string; ticketType: string } }).data).toMatchObject({
      status: 'ok',
      ticketType: 'vip',
    })
    expect(storedTicket.status).toBe('scanned')

    // 4. Repeat scan within idempotent window returns already_scanned
    const repeatVerify = makeResponse()
    await verifyHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer staff_tok' },
        body: { ticketQr: recipientQr },
      },
      repeatVerify.res,
    )
    expect(repeatVerify.state.status).toBe(200)
    expect((repeatVerify.state.body as { data: { status: string; ticketType: string } }).data).toMatchObject({
      status: 'already_scanned',
      ticketType: 'vip',
    })
  })
})

describe('POST /api/ticketing/cancel', () => {
  it('cancels a pending ticket using stripe_payment_intent and restores tier capacity atomically', async () => {
    mockAuthFetch(SENDER_ID)
    const rpcMock = vi.fn(async () => ({ data: true, error: null }))
    let selectedCols = ''
    createClientMock.mockReturnValue({
      auth: {
        getUser: async () => ({
          data: { user: { id: SENDER_ID } },
          error: null,
        }),
      },
      rpc: rpcMock,
      from: () => ({
        select: (cols: string) => {
          selectedCols = cols
          return {
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: TICKET_ID,
                  user_id: SENDER_ID,
                  event_id: EVENT_ID,
                  venue_id: VENUE_ID,
                  ticket_type: 'general_admission',
                  status: 'pending',
                  stripe_payment_intent: 'pi_pending_1',
                },
                error: null,
              }),
            }),
          }
        },
        update: () => ({
          eq: () => ({
            eq: async () => ({ error: null }),
          }),
        }),
      }),
    })

    const { res, state } = makeResponse()
    await cancelHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer user_tok' },
        body: { ticketId: TICKET_ID },
      },
      res,
    )

    expect(state.status).toBe(200)
    expect(selectedCols).toContain('ticket_type')
    expect(selectedCols).toContain('stripe_payment_intent')
    expect(selectedCols).not.toContain('payment_intent_id')
    expect(rpcMock).toHaveBeenCalledWith('adjust_event_ticket_capacity', {
      p_event_id: EVENT_ID,
      p_ticket_type: 'general_admission',
      p_delta: 1,
    })
  })
})

describe('POST /api/stripe/webhook', () => {
  it('marks all tickets paid and signs PULSE-TKT qr_code_secret on payment_intent.succeeded', async () => {
    const updates: Array<{ id: string; payload: Record<string, unknown> }> = []
    getServiceSupabaseMock.mockReturnValue({
      from: (table: string) => {
        if (table === 'stripe_webhook_events') {
          return {
            select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }),
            insert: async () => ({ error: null }),
          }
        }
        if (table === 'tickets') {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({
                  data: [
                    { id: 'tkt_a', user_id: SENDER_ID },
                    { id: 'tkt_b', user_id: SENDER_ID },
                  ],
                  error: null,
                }),
              }),
            }),
            update: (payload: Record<string, unknown>) => ({
              eq: (_col: string, id: string) => ({
                eq: async () => {
                  updates.push({ id, payload })
                  return { error: null }
                },
              }),
            }),
          }
        }
        throw new Error(`unexpected table: ${table}`)
      },
    })

    const raw = JSON.stringify({
      id: 'evt_pi_1',
      type: 'payment_intent.succeeded',
      data: {
        object: {
          id: 'pi_multi_1',
          metadata: { ticket_ids: 'tkt_a,tkt_b' },
        },
      },
    })
    const t = Math.floor(Date.now() / 1000)
    const v1 = createHmac('sha256', 'whsec_test_123').update(`${t}.${raw}`).digest('hex')

    const { res, state } = makeResponse()
    await stripeWebhookHandler(
      {
        method: 'POST',
        headers: { 'stripe-signature': `t=${t},v1=${v1}` },
        body: raw,
      },
      res,
    )

    expect(state.status).toBe(200)
    expect(updates).toHaveLength(2)
    for (const upd of updates) {
      expect(upd.payload.status).toBe('paid')
      const qr = String(upd.payload.qr_code_secret ?? '')
      const parsed = parseTicketQr(qr)
      expect(parsed).not.toBeNull()
      expect(await verifyTicketHmac(parsed!, HMAC_SECRET)).toBe(true)
    }
  })
})
