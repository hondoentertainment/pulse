// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestLike, ResponseLike } from '../../_lib/http.js'

const notifyLivePulseMock = vi.fn()

vi.mock('../../_lib/web-push-live.js', () => ({
  notifyLivePulse: (...args: unknown[]) => notifyLivePulseMock(...args),
}))

import handler from '../notify-live.js'

function createMockRes() {
  let statusCode = 200
  let jsonBody: unknown = undefined
  let ended = false
  const headers: Record<string, string> = {}

  const res: ResponseLike = {
    status(code: number) {
      statusCode = code
      return res
    },
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value
    },
    json(payload: unknown) {
      jsonBody = payload
    },
    end() {
      ended = true
    },
  }

  return {
    res,
    getStatus: () => statusCode,
    getJson: () => jsonBody,
    getHeaders: () => headers,
    isEnded: () => ended,
  }
}

function makeFakeJwt(sub: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify({ sub, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')
  return `${header}.${payload}.signature`
}

describe('POST /api/push/notify-live', () => {
  const originalEnv = {
    PULSE_WEBHOOK_SECRET: process.env.PULSE_WEBHOOK_SECRET,
    NOTIFY_LIVE_WEBHOOK_SECRET: process.env.NOTIFY_LIVE_WEBHOOK_SECRET,
  }

  beforeEach(() => {
    notifyLivePulseMock.mockReset()
    notifyLivePulseMock.mockResolvedValue({ attempted: true, sent: 1, skipped: 0, reason: 'ok' })
    delete process.env.PULSE_WEBHOOK_SECRET
    delete process.env.NOTIFY_LIVE_WEBHOOK_SECRET
  })

  afterEach(() => {
    if (originalEnv.PULSE_WEBHOOK_SECRET === undefined) delete process.env.PULSE_WEBHOOK_SECRET
    else process.env.PULSE_WEBHOOK_SECRET = originalEnv.PULSE_WEBHOOK_SECRET
    if (originalEnv.NOTIFY_LIVE_WEBHOOK_SECRET === undefined) delete process.env.NOTIFY_LIVE_WEBHOOK_SECRET
    else process.env.NOTIFY_LIVE_WEBHOOK_SECRET = originalEnv.NOTIFY_LIVE_WEBHOOK_SECRET
  })

  it('handles OPTIONS preflight with 204', async () => {
    const mock = createMockRes()
    await handler({ method: 'OPTIONS' }, mock.res)
    expect(mock.getStatus()).toBe(204)
    expect(mock.isEnded()).toBe(true)
    expect(notifyLivePulseMock).not.toHaveBeenCalled()
  })

  it('rejects non-POST methods with 405', async () => {
    const mock = createMockRes()
    await handler({ method: 'GET' }, mock.res)
    expect(mock.getStatus()).toBe(405)
    expect(notifyLivePulseMock).not.toHaveBeenCalled()
  })

  it('authenticates internal webhook callers with valid x-webhook-secret', async () => {
    process.env.PULSE_WEBHOOK_SECRET = 'internal-webhook-secret'
    const mock = createMockRes()
    const req: RequestLike = {
      method: 'POST',
      headers: { 'x-webhook-secret': 'internal-webhook-secret' },
      body: {
        venueId: 'venue-1',
        venueName: 'Neumos',
        caption: 'Electric night',
        energyRating: 'electric',
        pulseId: 'pulse-99',
        lat: 47.614,
        lng: -122.319,
      },
    }

    await handler(req, mock.res)

    expect(mock.getStatus()).toBe(200)
    expect(notifyLivePulseMock).toHaveBeenCalledWith({
      venueId: 'venue-1',
      venueName: 'Neumos',
      caption: 'Electric night',
      energyRating: 'electric',
      pulseId: 'pulse-99',
      authorUserId: null,
      venueLocation: { lat: 47.614, lng: -122.319 },
    })
  })

  it('rejects invalid x-webhook-secret or unconfigured server secret with 401', async () => {
    const unconfiguredMock = createMockRes()
    await handler(
      {
        method: 'POST',
        headers: { 'x-webhook-secret': 'some-secret' },
        body: { venueId: 'venue-1', venueName: 'Neumos' },
      },
      unconfiguredMock.res,
    )
    expect(unconfiguredMock.getStatus()).toBe(401)

    process.env.PULSE_WEBHOOK_SECRET = 'expected-secret'
    const wrongMock = createMockRes()
    await handler(
      {
        method: 'POST',
        headers: { 'x-webhook-secret': 'wrong-secret-length' },
        body: { venueId: 'venue-1', venueName: 'Neumos' },
      },
      wrongMock.res,
    )
    expect(wrongMock.getStatus()).toBe(401)
    expect(notifyLivePulseMock).not.toHaveBeenCalled()
  })

  it('continues to authenticate direct client calls via Bearer JWT', async () => {
    const mock = createMockRes()
    const req: RequestLike = {
      method: 'POST',
      headers: { authorization: `Bearer ${makeFakeJwt('user-42')}` },
      body: {
        venueId: 'venue-1',
        venueName: 'Neumos',
        caption: 'Great vibe',
      },
    }

    await handler(req, mock.res)

    expect(mock.getStatus()).toBe(200)
    expect(notifyLivePulseMock).toHaveBeenCalledWith({
      venueId: 'venue-1',
      venueName: 'Neumos',
      caption: 'Great vibe',
      energyRating: undefined,
      pulseId: undefined,
      authorUserId: 'user-42',
      venueLocation: null,
    })
  })

  it('rejects unauthenticated requests with 401', async () => {
    const mock = createMockRes()
    await handler(
      {
        method: 'POST',
        headers: {},
        body: { venueId: 'venue-1', venueName: 'Neumos' },
      },
      mock.res,
    )
    expect(mock.getStatus()).toBe(401)
    expect(notifyLivePulseMock).not.toHaveBeenCalled()
  })
})
