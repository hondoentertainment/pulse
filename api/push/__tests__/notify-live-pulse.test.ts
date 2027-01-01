// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { afterEach, describe, expect, it, vi } from 'vitest'

type EdgeHandler = (req: Request) => Promise<Response> | Response

interface LoadEdgeOptions {
  env: Record<string, string | undefined>
  fetchMock?: typeof fetch
}

function loadNotifyLivePulseHandler(options: LoadEdgeOptions): EdgeHandler {
  const filePath = resolve(process.cwd(), 'supabase/functions/notify-live-pulse/index.ts')
  const source = readFileSync(filePath, 'utf8').replace(
    /^\s*import\s+["']jsr:@supabase\/functions-js\/edge-runtime\.d\.ts["'];?\s*$/m,
    '',
  )

  const transpiled = ts.transpileModule(source, {
    fileName: filePath,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  })

  let registeredHandler: EdgeHandler | null = null
  const denoStub = {
    env: {
      get: (key: string) => options.env[key],
    },
    serve: (handler: EdgeHandler) => {
      registeredHandler = handler
    },
  }

  const runModule = new Function('Deno', 'fetch', transpiled.outputText) as (
    deno: typeof denoStub,
    fetchImpl: typeof fetch,
  ) => void

  runModule(denoStub, options.fetchMock ?? globalThis.fetch)

  if (!registeredHandler) {
    throw new Error('notify-live-pulse did not register a Deno.serve handler')
  }
  return registeredHandler
}

describe('supabase/functions/notify-live-pulse', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('responds to OPTIONS preflight with CORS headers', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    const handler = loadNotifyLivePulseHandler({ env: {}, fetchMock })

    const res = await handler(
      new Request('http://127.0.0.1/functions/v1/notify-live-pulse', { method: 'OPTIONS' }),
    )

    expect(res.status).toBe(200)
    expect(await res.text()).toBe('ok')
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each(['GET', 'PUT', 'PATCH', 'DELETE'])('rejects %s requests with HTTP 405 before calling fetch', async (method) => {
    const fetchMock = vi.fn<typeof fetch>()
    const handler = loadNotifyLivePulseHandler({
      env: {
        PULSE_WEBHOOK_SECRET: 'super-secret-token',
        VAPID_PUBLIC_KEY: 'pub',
        VAPID_PRIVATE_KEY: 'priv',
        PULSE_API_BASE_URL: 'https://pulse.example.com',
      },
      fetchMock,
    })

    const res = await handler(
      new Request('http://127.0.0.1/functions/v1/notify-live-pulse', {
        method,
        headers: { 'x-webhook-secret': 'super-secret-token' },
      }),
    )

    expect(res.status).toBe(405)
    expect(res.headers.get('Allow')).toBe('POST, OPTIONS')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fails closed with HTTP 500 when webhook secret env var is unset (even if VAPID keys are missing)', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    const handler = loadNotifyLivePulseHandler({
      env: {
        PULSE_API_BASE_URL: 'https://pulse.example.com',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
      },
      fetchMock,
    })

    const res = await handler(
      new Request('http://127.0.0.1/functions/v1/notify-live-pulse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ venueId: 'v1', venueName: 'Neumos' }),
      }),
    )

    expect(res.status).toBe(500)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects unauthenticated POST with HTTP 401 without calling fetch (even if VAPID keys are missing)', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    const handler = loadNotifyLivePulseHandler({
      env: {
        PULSE_WEBHOOK_SECRET: 'expected-webhook-secret',
        PULSE_API_BASE_URL: 'https://pulse.example.com',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
      },
      fetchMock,
    })

    const res = await handler(
      new Request('http://127.0.0.1/functions/v1/notify-live-pulse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ venueId: 'test-venue-id', venueName: 'Test Venue', pulseId: 'test-pulse-id' }),
      }),
    )

    expect(res.status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects invalid webhook secrets (same length and mismatched length) with HTTP 401 without calling fetch', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    const handler = loadNotifyLivePulseHandler({
      env: {
        PULSE_WEBHOOK_SECRET: 'expected-webhook-secret',
        VAPID_PUBLIC_KEY: 'pub',
        VAPID_PRIVATE_KEY: 'priv',
        PULSE_API_BASE_URL: 'https://pulse.example.com',
      },
      fetchMock,
    })

    for (const badSecret of ['short', 'expected-webhook-secreX', 'much-longer-than-expected-webhook-secret-value']) {
      const res = await handler(
        new Request('http://127.0.0.1/functions/v1/notify-live-pulse', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-webhook-secret': badSecret,
          },
          body: JSON.stringify({ venueId: 'v1', venueName: 'Neumos' }),
        }),
      )
      expect(res.status).toBe(401)
    }

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns missing_vapid no-op only after authentication succeeds', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    const handler = loadNotifyLivePulseHandler({
      env: {
        NOTIFY_LIVE_WEBHOOK_SECRET: 'fallback-secret',
        PULSE_API_BASE_URL: 'https://pulse.example.com',
      },
      fetchMock,
    })

    const res = await handler(
      new Request('http://127.0.0.1/functions/v1/notify-live-pulse', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-webhook-secret': 'fallback-secret',
        },
        body: JSON.stringify({ venueId: 'v1', venueName: 'Neumos' }),
      }),
    )

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ attempted: false, sent: 0, reason: 'missing_vapid' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects malformed or missing required fields with HTTP 400 after authentication', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    const handler = loadNotifyLivePulseHandler({
      env: {
        PULSE_WEBHOOK_SECRET: 'valid-secret',
        VAPID_PUBLIC_KEY: 'pub',
        VAPID_PRIVATE_KEY: 'priv',
        PULSE_API_BASE_URL: 'https://pulse.example.com',
      },
      fetchMock,
    })

    const badJsonRes = await handler(
      new Request('http://127.0.0.1/functions/v1/notify-live-pulse', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-webhook-secret': 'valid-secret',
        },
        body: '{not-json',
      }),
    )
    expect(badJsonRes.status).toBe(400)

    const missingVenueRes = await handler(
      new Request('http://127.0.0.1/functions/v1/notify-live-pulse', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-webhook-secret': 'valid-secret',
        },
        body: JSON.stringify({ venueId: 'v1' }),
      }),
    )
    expect(missingVenueRes.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('forwards only allowlisted fields with x-webhook-secret and never sends SUPABASE_SERVICE_ROLE_KEY', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ data: { notify: { attempted: true, sent: 2, skipped: 0, reason: 'ok' } } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    const handler = loadNotifyLivePulseHandler({
      env: {
        PULSE_WEBHOOK_SECRET: 'valid-secret',
        VAPID_PUBLIC_KEY: 'pub',
        VAPID_PRIVATE_KEY: 'priv',
        PULSE_API_BASE_URL: 'https://pulse.example.com/',
        SUPABASE_SERVICE_ROLE_KEY: 'super-privileged-service-role-key',
      },
      fetchMock,
    })

    const res = await handler(
      new Request('http://127.0.0.1/functions/v1/notify-live-pulse', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-webhook-secret': 'valid-secret',
        },
        body: JSON.stringify({
          venueId: 'venue-1',
          venueName: 'Neumos',
          caption: 'Packed dance floor',
          energyRating: 'electric',
          lat: 47.614,
          lng: -122.319,
          pulseId: 'pulse-123',
          authorUserId: 'spoofed-user',
          isAdmin: true,
          extraField: 'should-be-dropped',
        }),
      }),
    )

    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://pulse.example.com/api/push/notify-live')
    expect(init?.method).toBe('POST')

    const headers = init?.headers as Record<string, string>
    expect(headers['x-webhook-secret']).toBe('valid-secret')
    expect(headers.Authorization).toBeUndefined()
    expect(headers.authorization).toBeUndefined()

    const forwardedBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    expect(forwardedBody).toEqual({
      venueId: 'venue-1',
      venueName: 'Neumos',
      caption: 'Packed dance floor',
      energyRating: 'electric',
      lat: 47.614,
      lng: -122.319,
      pulseId: 'pulse-123',
    })
  })
})
