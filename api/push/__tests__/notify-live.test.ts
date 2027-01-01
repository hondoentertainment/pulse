import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestLike, ResponseLike } from '../../_lib/http.js'

const { mockRequireAuth, mockNotifyLivePulse } = vi.hoisted(() => ({
  mockRequireAuth: vi.fn(),
  mockNotifyLivePulse: vi.fn(),
}))

vi.mock('../../_lib/auth.js', () => ({
  requireAuth: mockRequireAuth,
}))

vi.mock('../../_lib/web-push-live.js', () => ({
  notifyLivePulse: mockNotifyLivePulse,
}))

import handler from '../notify-live.js'

function createMockRes() {
  let statusCode = 200
  let jsonBody: unknown
  const res: ResponseLike = {
    status(code: number) {
      statusCode = code
      return res
    },
    json(body: unknown) {
      jsonBody = body
    },
    setHeader() {},
    end() {},
  }
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => jsonBody,
  }
}

describe('POST /api/push/notify-live', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockRequireAuth.mockReturnValue({
      ok: true,
      context: { userId: 'author-1' },
    })
    mockNotifyLivePulse.mockResolvedValue({
      attempted: true,
      sent: 1,
      skipped: 0,
      reason: 'ok',
    })
  })

  it('forwards optional pulseId to notifyLivePulse', async () => {
    const req: RequestLike = {
      method: 'POST',
      body: {
        venueId: 'neumos',
        venueName: 'Neumos',
        pulseId: '11111111-2222-4333-8444-555555555555',
        caption: 'Packed',
        energyRating: 'electric',
        lat: 47.6139,
        lng: -122.3197,
      },
    }
    const { res, getStatus } = createMockRes()

    await handler(req, res)

    expect(getStatus()).toBe(200)
    expect(mockNotifyLivePulse).toHaveBeenCalledWith({
      venueId: 'neumos',
      venueName: 'Neumos',
      pulseId: '11111111-2222-4333-8444-555555555555',
      caption: 'Packed',
      energyRating: 'electric',
      authorUserId: 'author-1',
      venueLocation: { lat: 47.6139, lng: -122.3197 },
    })
  })

  it('accepts requests from older clients that omit pulseId', async () => {
    const req: RequestLike = {
      method: 'POST',
      body: {
        venueId: 'neumos',
        venueName: 'Neumos',
        energyRating: 'electric',
      },
    }
    const { res, getStatus } = createMockRes()

    await handler(req, res)

    expect(getStatus()).toBe(200)
    expect(mockNotifyLivePulse).toHaveBeenCalledWith({
      venueId: 'neumos',
      venueName: 'Neumos',
      pulseId: undefined,
      caption: undefined,
      energyRating: 'electric',
      authorUserId: 'author-1',
      venueLocation: null,
    })
  })
})
