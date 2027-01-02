import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestLike, ResponseLike } from '../_lib/http'

const {
  createUserClientMock,
  createAnonClientMock,
  assertWriteRateLimitMock,
} = vi.hoisted(() => ({
  createUserClientMock: vi.fn(),
  createAnonClientMock: vi.fn(),
  assertWriteRateLimitMock: vi.fn(),
}))

vi.mock('../_lib/supabase-server.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../_lib/supabase-server')>()
  return {
    ...actual,
    createUserClient: (...args: unknown[]) => createUserClientMock(...args),
    createAnonClient: () => createAnonClientMock(),
  }
})

vi.mock('../_lib/rate-limit.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../_lib/rate-limit')>()
  return {
    ...actual,
    assertWriteRateLimit: (...args: unknown[]) => assertWriteRateLimitMock(...args),
  }
})

import uploadUrlHandler from '../video/upload-url'
import publishHandler from '../video/publish'
import feedHandler from '../video/feed'
import reportHandler from '../video/report'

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

function makeJwt(sub: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(
    JSON.stringify({ sub, exp: Math.floor(Date.now() / 1000) + 3600 }),
  ).toString('base64url')
  return `${header}.${payload}.sig`
}

const ENV_KEYS = [
  'SUPABASE_URL',
  'VITE_SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'VITE_SUPABASE_ANON_KEY',
] as const

describe('video API endpoints backed by Supabase', () => {
  const prevEnv: Record<string, string | undefined> = {}

  beforeEach(() => {
    for (const k of ENV_KEYS) prevEnv[k] = process.env[k]
    process.env.SUPABASE_URL = 'https://live-project.supabase.co'
    process.env.SUPABASE_ANON_KEY = 'anon-key-123'
    createUserClientMock.mockReset()
    createAnonClientMock.mockReset()
    assertWriteRateLimitMock.mockReset()
    assertWriteRateLimitMock.mockResolvedValue({ allowed: true, ok: true, remaining: 9 })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    for (const k of ENV_KEYS) {
      if (prevEnv[k] === undefined) delete process.env[k]
      else process.env[k] = prevEnv[k]
    }
  })

  it('returns a live Supabase Storage signed upload URL for pulse-videos', async () => {
    const createSignedUploadUrl = vi.fn().mockResolvedValue({
      data: {
        signedUrl: 'https://live-project.supabase.co/storage/v1/object/upload/sign/pulse-videos/user-1/clip.mp4?token=live-tok',
        path: 'user-1/clip.mp4',
        token: 'live-tok',
      },
      error: null,
    })
    createUserClientMock.mockReturnValue({
      storage: { from: () => ({ createSignedUploadUrl }) },
    })

    const res = await invoke(uploadUrlHandler, {
      method: 'POST',
      headers: { authorization: `Bearer ${makeJwt('user-1')}` },
      body: { filename: 'clip.mp4', mime: 'video/mp4', bytes: 1024 * 500 },
    })

    expect(res.statusCode).toBe(201)
    const data = (res.body as { data: { signedUrl: string; bucket: string; path: string } }).data
    expect(data.bucket).toBe('pulse-videos')
    expect(data.signedUrl).toContain('https://live-project.supabase.co/storage/v1/object/upload/sign/pulse-videos/')
    expect(data.signedUrl).not.toContain('placeholder.supabase.co')
    expect(createSignedUploadUrl).toHaveBeenCalledTimes(1)
  })

  it('returns 503 on upload-url when Supabase credentials are missing', async () => {
    delete process.env.SUPABASE_URL
    delete process.env.VITE_SUPABASE_URL

    const res = await invoke(uploadUrlHandler, {
      method: 'POST',
      headers: { authorization: `Bearer ${makeJwt('user-1')}` },
      body: { filename: 'clip.mp4', mime: 'video/mp4', bytes: 1024 },
    })

    expect(res.statusCode).toBe(503)
  })

  it('publishes a video pulse with the configured Supabase public URL and serves it via feed', async () => {
    const persistedRows: Array<Record<string, unknown>> = []

    const makeUserClient = () => ({
      from: (table: string) => {
        expect(table).toBe('pulses')
        return {
          select: (_cols: string, opts?: { count?: string; head?: boolean }) => {
            if (opts?.head) {
              const chain = {
                eq: () => chain,
                not: () => chain,
                is: () => chain,
                gte: async () => ({ count: persistedRows.length, error: null }),
              }
              return chain
            }
            return {}
          },
          insert: (payload: Record<string, unknown>) => ({
            select: () => ({
              single: async () => {
                const row = {
                  id: '11111111-1111-4111-8111-111111111111',
                  ...payload,
                  reactions: { fire: [], eyes: [], skull: [], lightning: [] },
                  created_at: new Date().toISOString(),
                  venues: { pulse_score: 82, location_lat: 47.61, location_lng: -122.33 },
                }
                persistedRows.push(row)
                return { data: row, error: null }
              },
            }),
          }),
        }
      },
    })

    const makeAnonClient = () => ({
      from: (table: string) => {
        expect(table).toBe('pulses')
        const chain = {
          select: () => chain,
          not: () => chain,
          is: () => chain,
          gt: () => chain,
          order: () => chain,
          limit: async () => ({ data: persistedRows, error: null }),
        }
        return chain
      },
    })

    createUserClientMock.mockImplementation(() => makeUserClient())
    createAnonClientMock.mockImplementation(() => makeAnonClient())

    const pubRes = await invoke(publishHandler, {
      method: 'POST',
      headers: { authorization: `Bearer ${makeJwt('user-1')}` },
      body: {
        venueId: 'venue-uuid-1',
        caption: 'Great DJ set tonight',
        hashtags: ['nightlife'],
        videoStorageKey: 'user-1/123-clip.mp4',
        durationMs: 12000,
        width: 1080,
        height: 1920,
        mime: 'video/mp4',
        bytes: 4_000_000,
        venueLat: 47.61,
        venueLng: -122.33,
      },
    })

    expect(pubRes.statusCode).toBe(201)
    const published = (pubRes.body as { data: { pulse: { id: string; videoUrl: string } } }).data.pulse
    expect(published.videoUrl).toBe(
      'https://live-project.supabase.co/storage/v1/object/public/pulse-videos/user-1/123-clip.mp4',
    )

    // Subsequent feed call (simulating a fresh serverless instance) reads persisted row from Supabase
    const feedRes = await invoke(feedHandler, {
      method: 'GET',
      query: { limit: '10', lat: '47.61', lng: '-122.33' },
    })

    expect(feedRes.statusCode).toBe(200)
    const items = (feedRes.body as { data: { items: Array<{ id: string; videoUrl: string }> } }).data.items
    expect(items).toHaveLength(1)
    expect(items[0].id).toBe(published.id)
    expect(items[0].videoUrl).toBe(published.videoUrl)
  })

  it('persists video moderation reports into video_reports via Supabase', async () => {
    const insertMock = vi.fn().mockImplementation((payload: Record<string, unknown>) => ({
      select: () => ({
        single: async () => ({
          data: {
            id: '22222222-2222-4222-8222-222222222222',
            ...payload,
            created_at: '2027-01-01T00:00:00.000Z',
            resolved_at: null,
            action_taken: null,
          },
          error: null,
        }),
      }),
    }))

    createUserClientMock.mockReturnValue({
      from: (table: string) => {
        expect(table).toBe('video_reports')
        return { insert: insertMock }
      },
    })

    const res = await invoke(reportHandler, {
      method: 'POST',
      headers: { authorization: `Bearer ${makeJwt('reporter-1')}` },
      body: {
        pulseId: '11111111-1111-4111-8111-111111111111',
        reason: 'spam',
        note: 'Duplicate promo clip',
      },
    })

    expect(res.statusCode).toBe(201)
    expect(insertMock).toHaveBeenCalledWith({
      pulse_id: '11111111-1111-4111-8111-111111111111',
      reporter_user_id: 'reporter-1',
      reason: 'spam',
      note: 'Duplicate promo clip',
    })
  })
})
