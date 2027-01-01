/**
 * Integration tests verifying that all privileged Pulse API handlers validate
 * bearer tokens authoritatively via Supabase Auth (`/auth/v1/user`) before
 * issuing any PostgREST (`/rest/v1/`) or Stripe calls, and that push token
 * handlers use user-scoped RLS rather than service-role keys.
 */
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import venueMetadataHandler from '../admin/venue-metadata.js'
import venuePayoutOnboardingHandler from '../venue-payouts/onboarding.js'
import reservationUpdateHandler from '../reservations/update.js'
import reservationRequestHandler from '../reservations/request.js'
import pushRegisterHandler from '../push/register.js'
import pushUnregisterHandler from '../push/unregister.js'
import notifyLiveHandler from '../push/notify-live.js'
import notifyImHereHandler from '../push/notify-im-here.js'
import pulseHideHandler from '../pulses/hide.js'

interface RecordedRequest {
  method: string
  pathname: string
  authorization?: string
  apikey?: string
}

function b64url(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), 'utf8')
    .toString('base64')
    .replace(/=+$/, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
}

const unsignedAdminJwt = [
  b64url({ alg: 'none', typ: 'JWT' }),
  b64url({ sub: 'test-marker-user', app_metadata: { role: 'admin' }, exp: 4102444800 }),
  'invalid-sig',
].join('.')

function buildResponse() {
  const captured: { status: number; body: unknown } = { status: 0, body: undefined }
  return {
    captured,
    res: {
      status(code: number) {
        captured.status = code
        return this
      },
      setHeader() {
        // no-op
      },
      json(payload: unknown) {
        captured.body = payload
      },
      end() {
        // no-op
      },
    },
  }
}

describe('Supabase Auth verification & RLS enforcement across API handlers', () => {
  let server: http.Server
  let baseUrl = ''
  const requests: RecordedRequest[] = []
  let authMode: 'reject' | 'accept' = 'reject'

  const savedEnv: Record<string, string | undefined> = {}
  const envKeys = [
    'SUPABASE_URL',
    'VITE_SUPABASE_URL',
    'SUPABASE_ANON_KEY',
    'VITE_SUPABASE_ANON_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_SERVICE_ROLE',
    'SUPABASE_SERVICE_KEY',
  ]

  beforeAll(async () => {
    for (const key of envKeys) savedEnv[key] = process.env[key]

    server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      requests.push({
        method: req.method ?? 'GET',
        pathname: url.pathname,
        authorization: req.headers.authorization,
        apikey: typeof req.headers.apikey === 'string' ? req.headers.apikey : undefined,
      })

      if (url.pathname === '/auth/v1/user') {
        if (authMode === 'reject') {
          res.writeHead(401, { 'Content-Type': 'application/json' })
          res.end('{"message":"invalid JWT"}')
          return
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            id: 'verified-user-123',
            email: 'user@example.com',
            role: 'authenticated',
            app_metadata: { role: 'user' },
          }),
        )
        return
      }

      if (url.pathname.startsWith('/rest/v1/')) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end('[]')
        return
      }

      res.writeHead(404)
      res.end()
    })

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve())
    })
    const addr = server.address() as AddressInfo
    baseUrl = `http://127.0.0.1:${addr.port}`
  })

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()))
    })
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
  })

  beforeEach(() => {
    requests.length = 0
    authMode = 'reject'
    process.env.SUPABASE_URL = baseUrl
    process.env.SUPABASE_ANON_KEY = 'test-anon-key'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key'
    process.env.SUPABASE_SERVICE_ROLE = 'test-service-role-key'
    delete process.env.VITE_SUPABASE_URL
    delete process.env.VITE_SUPABASE_ANON_KEY
  })

  const handlers: Array<{
    name: string
    handler: (req: { method?: string; headers?: Record<string, string>; body?: unknown }, res: ReturnType<typeof buildResponse>['res']) => Promise<void>
    body: Record<string, unknown>
  }> = [
    {
      name: 'api/admin/venue-metadata',
      handler: venueMetadataHandler,
      body: { venue_id: 'venue-1', dress_code: 'casual' },
    },
    {
      name: 'api/venue-payouts/onboarding',
      handler: venuePayoutOnboardingHandler,
      body: {
        venue_id: '11111111-1111-4111-8111-111111111111',
        refresh_url: 'https://pulse.app/refresh',
        return_url: 'https://pulse.app/return',
      },
    },
    {
      name: 'api/reservations/update',
      handler: reservationUpdateHandler,
      body: {
        reservation_id: '22222222-2222-4222-8222-222222222222',
        status: 'confirmed',
      },
    },
    {
      name: 'api/reservations/request',
      handler: reservationRequestHandler,
      body: {
        venue_id: '11111111-1111-4111-8111-111111111111',
        party_size: 4,
        starts_at: '2026-12-31T20:00:00.000Z',
      },
    },
    {
      name: 'api/push/register',
      handler: pushRegisterHandler,
      body: { token: 'device-token-123', platform: 'ios' },
    },
    {
      name: 'api/push/unregister',
      handler: pushUnregisterHandler,
      body: { token: 'device-token-123' },
    },
    {
      name: 'api/push/notify-live',
      handler: notifyLiveHandler,
      body: { venueId: 'venue-1', venueName: 'Test Venue' },
    },
    {
      name: 'api/push/notify-im-here',
      handler: notifyImHereHandler,
      body: { venueId: 'venue-1', venueName: 'Test Venue' },
    },
    {
      name: 'api/pulses/hide',
      handler: pulseHideHandler,
      body: { pulseId: 'pulse-1', note: 'test' },
    },
  ]

  for (const entry of handlers) {
    it(`${entry.name} rejects an unsigned JWT with 401 and makes zero /rest/v1/ calls`, async () => {
      const { res, captured } = buildResponse()
      await entry.handler(
        {
          method: 'POST',
          headers: { authorization: `Bearer ${unsignedAdminJwt}` },
          body: entry.body,
        },
        res,
      )

      expect(captured.status).toBe(401)
      expect(requests.some((r) => r.pathname === '/auth/v1/user')).toBe(true)
      expect(requests.filter((r) => r.pathname.startsWith('/rest/v1/'))).toHaveLength(0)
    })

    it(`${entry.name} fails closed with 401 when SUPABASE_URL or SUPABASE_ANON_KEY is missing`, async () => {
      delete process.env.SUPABASE_ANON_KEY
      const { res, captured } = buildResponse()
      await entry.handler(
        {
          method: 'POST',
          headers: { authorization: `Bearer ${unsignedAdminJwt}` },
          body: entry.body,
        },
        res,
      )

      expect(captured.status).toBe(401)
      expect(requests.filter((r) => r.pathname.startsWith('/rest/v1/'))).toHaveLength(0)
    })
  }

  it('api/push/register uses user-scoped RLS client (not service role key) after verifying JWT', async () => {
    authMode = 'accept'
    const validToken = 'valid-session-jwt'
    const { res, captured } = buildResponse()
    await pushRegisterHandler(
      {
        method: 'POST',
        headers: { authorization: `Bearer ${validToken}` },
        body: { token: 'device-token-123', platform: 'ios' },
      },
      res,
    )

    expect(captured.status).toBe(200)
    const restCalls = requests.filter((r) => r.pathname.startsWith('/rest/v1/push_tokens'))
    expect(restCalls).toHaveLength(1)
    expect(restCalls[0].authorization).toBe(`Bearer ${validToken}`)
    expect(restCalls[0].apikey).toBe('test-anon-key')
  })

  it('api/push/unregister uses user-scoped RLS client (not service role key) after verifying JWT', async () => {
    authMode = 'accept'
    const validToken = 'valid-session-jwt'
    const { res, captured } = buildResponse()
    await pushUnregisterHandler(
      {
        method: 'POST',
        headers: { authorization: `Bearer ${validToken}` },
        body: { token: 'device-token-123' },
      },
      res,
    )

    expect(captured.status).toBe(200)
    const restCalls = requests.filter((r) => r.pathname.startsWith('/rest/v1/push_tokens'))
    expect(restCalls).toHaveLength(1)
    expect(restCalls[0].authorization).toBe(`Bearer ${validToken}`)
    expect(restCalls[0].apikey).toBe('test-anon-key')
  })
})
