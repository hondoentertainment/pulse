import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHmac } from 'node:crypto'
import type { RequestLike, ResponseLike } from '../../_lib/http'
import handler from '../sign'

const ENV_KEYS = [
  'SUPABASE_URL',
  'VITE_SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'VITE_SUPABASE_ANON_KEY',
  'SUPABASE_ADMIN_EMAILS',
  'WEBHOOK_HMAC_SECRET',
  'WEBHOOK_HMAC_SECRET_PARTNER_A',
] as const

interface SignedPayloadResponse {
  data: {
    event: string
    timestamp: number
    data: Record<string, unknown>
    signature: string
  }
}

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

function makeRequest(
  body: Record<string, unknown>,
  token?: string,
  ip = '127.0.0.1',
): RequestLike {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-forwarded-for': ip,
  }
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`
  }
  return { method: 'POST', body, headers }
}

describe('POST /api/webhooks/sign', () => {
  const previousEnv: Record<string, string | undefined> = {}
  const originalFetch = globalThis.fetch
  let ipCounter = 1

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      previousEnv[key] = process.env[key]
      delete process.env[key]
    }
    process.env.SUPABASE_URL = 'https://pulse.supabase.test'
    process.env.SUPABASE_ANON_KEY = 'anon-key-test'
    process.env.SUPABASE_ADMIN_EMAILS = 'admin@example.test'
    process.env.WEBHOOK_HMAC_SECRET = 'default-signing-secret'
    process.env.WEBHOOK_HMAC_SECRET_PARTNER_A = 'partner-a-signing-secret'
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
    for (const key of ENV_KEYS) {
      if (previousEnv[key] === undefined) delete process.env[key]
      else process.env[key] = previousEnv[key]
    }
  })

  function nextIp(): string {
    ipCounter += 1
    return `10.0.0.${ipCounter}`
  }

  it('returns 401 when Authorization header is missing', async () => {
    const fetchSpy = vi.fn()
    globalThis.fetch = fetchSpy as unknown as typeof fetch

    const { res, state } = makeResponse()
    await handler(
      makeRequest({ event: 'test.marker', data: { proof: 'inert' }, subscriptionId: 'partner-a' }, undefined, nextIp()),
      res,
    )

    expect(state.status).toBe(401)
    expect(state.body).toEqual({ error: 'Missing Bearer token' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('returns 401 when Supabase rejects the Bearer token', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
    }) as unknown as typeof fetch

    const { res, state } = makeResponse()
    await handler(
      makeRequest({ event: 'test.marker', data: { proof: 'inert' } }, 'invalid-jwt', nextIp()),
      res,
    )

    expect(state.status).toBe(401)
    expect(state.body).toEqual({ error: 'Auth rejected (401)' })
  })

  it('returns 403 without signing for an authenticated non-admin user', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        id: 'user-regular-1',
        email: 'regular-user@example.test',
        role: 'authenticated',
      }),
    }) as unknown as typeof fetch

    const { res, state } = makeResponse()
    await handler(
      makeRequest(
        { event: 'test.marker', data: { proof: 'inert' }, subscriptionId: 'partner-a' },
        'mock-non-admin-jwt',
        nextIp(),
      ),
      res,
    )

    expect(state.status).toBe(403)
    expect(state.body).toEqual({ error: 'Admin access required' })
  })

  it('fails closed with 403 when SUPABASE_ADMIN_EMAILS is unset or empty', async () => {
    delete process.env.SUPABASE_ADMIN_EMAILS
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        id: 'user-admin-1',
        email: 'admin@example.test',
        role: 'authenticated',
      }),
    }) as unknown as typeof fetch

    const { res, state } = makeResponse()
    await handler(
      makeRequest(
        { event: 'test.marker', data: { proof: 'inert' }, subscriptionId: 'partner-a' },
        'mock-admin-jwt',
        nextIp(),
      ),
      res,
    )

    expect(state.status).toBe(403)
    expect(state.body).toEqual({ error: 'Admin access required' })
  })

  it('returns 200 with a valid scoped HMAC-SHA256 signature for an authenticated admin user', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        id: 'user-admin-1',
        email: 'Admin@Example.Test',
        role: 'authenticated',
      }),
    }) as unknown as typeof fetch

    const { res, state } = makeResponse()
    await handler(
      makeRequest(
        { event: 'test.marker', data: { proof: 'inert' }, subscriptionId: 'partner-a' },
        'mock-admin-jwt',
        nextIp(),
      ),
      res,
    )

    expect(state.status).toBe(200)
    const body = state.body as SignedPayloadResponse
    expect(body.data.event).toBe('test.marker')
    expect(body.data.data).toEqual({ proof: 'inert' })
    expect(typeof body.data.timestamp).toBe('number')

    const canonical = JSON.stringify({
      event: body.data.event,
      timestamp: body.data.timestamp,
      data: body.data.data,
    })
    const expectedSignature = createHmac('sha256', 'partner-a-signing-secret')
      .update(canonical)
      .digest('hex')
    expect(body.data.signature).toBe(expectedSignature)
  })

  it('falls back to WEBHOOK_HMAC_SECRET for an admin request without subscriptionId', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        id: 'user-admin-1',
        email: 'admin@example.test',
        role: 'authenticated',
      }),
    }) as unknown as typeof fetch

    const { res, state } = makeResponse()
    await handler(
      makeRequest(
        { event: 'venue.updated', data: { venueId: 'v-1' } },
        'mock-admin-jwt',
        nextIp(),
      ),
      res,
    )

    expect(state.status).toBe(200)
    const body = state.body as SignedPayloadResponse
    const canonical = JSON.stringify({
      event: body.data.event,
      timestamp: body.data.timestamp,
      data: body.data.data,
    })
    const expectedSignature = createHmac('sha256', 'default-signing-secret')
      .update(canonical)
      .digest('hex')
    expect(body.data.signature).toBe(expectedSignature)
  })
})
