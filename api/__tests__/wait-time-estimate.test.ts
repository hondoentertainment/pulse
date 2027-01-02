import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import handler from '../wait-time/estimate'

const ENV_KEYS = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SERVICE_KEY'] as const

describe('GET /api/wait-time/estimate', () => {
  const prevEnv: Record<string, string | undefined> = {}

  beforeEach(() => {
    for (const k of ENV_KEYS) {
      prevEnv[k] = process.env[k]
      delete process.env[k]
    }
    globalThis.__waitTimeCache?.clear()
  })

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (prevEnv[k] === undefined) delete process.env[k]
      else process.env[k] = prevEnv[k]
    }
    delete (globalThis as unknown as Record<string, unknown>).__pulseApiStore
  })

  it('returns an empty telemetry sample instead of reading globalThis.__pulseApiStore when Supabase env is absent', async () => {
    ;(globalThis as unknown as Record<string, unknown>).__pulseApiStore = [
      {
        venueId: 'venue-123',
        createdAt: new Date().toISOString(),
        energyRating: 'electric',
      },
    ]

    let statusCode = 0
    let body: unknown = null
    const res = {
      status(code: number) {
        statusCode = code
        return res
      },
      setHeader() {},
      json(payload: unknown) {
        body = payload
      },
      end() {},
    }

    await handler(
      {
        method: 'GET',
        query: { venueId: 'venue-123' },
        headers: { 'x-forwarded-for': '203.0.113.5' },
      },
      res,
    )

    expect(statusCode).toBe(200)
    const data = (body as { data: { sampleSize: number; venueId: string } }).data
    expect(data.venueId).toBe('venue-123')
    expect(data.sampleSize).toBe(0)
  })
})
