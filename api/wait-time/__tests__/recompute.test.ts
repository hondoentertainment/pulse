import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import handler from '../recompute'
import { estimateWaitTime } from '../../../src/lib/wait-time-estimator'

interface MockResponseState {
  status: number
  headers: Record<string, string>
  body: unknown
  ended: boolean
}

function makeResponse() {
  const state: MockResponseState = {
    status: 0,
    headers: {},
    body: undefined,
    ended: false,
  }
  const res = {
    status(code: number) {
      state.status = code
      return res
    },
    setHeader(name: string, value: string) {
      state.headers[name] = value
    },
    json(payload: unknown) {
      state.body = payload
    },
    end() {
      state.ended = true
    },
  }
  return { res, state }
}

interface PulseFixture {
  venue_id: string
  created_at: string
  energy_rating: 'dead' | 'chill' | 'buzzing' | 'electric'
}

interface PresenceFixture {
  venue_id: string
  last_seen_at: string
}

interface PersistedWaitTimeRow {
  venue_id: string
  estimated_minutes: number
  confidence: 'low' | 'med' | 'high'
  sample_size: number
  computed_at: string
}

function jsonResponse(data: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => data,
  } as Response
}

function extractInVenueIds(url: string): string[] {
  const match = url.match(/venue_id=in\.\(([^)]*)\)/)
  if (!match || !match[1]) return []
  return match[1].split(',').map((raw) => {
    const decoded = decodeURIComponent(raw)
    if (decoded.startsWith('"') && decoded.endsWith('"')) {
      return decoded.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\')
    }
    return decoded
  })
}

function makeFixtures(count: number, nowMs: number): {
  pulses: PulseFixture[]
  presence: PresenceFixture[]
} {
  const pulses: PulseFixture[] = []
  const presence: PresenceFixture[] = []
  const ratings: Array<PulseFixture['energy_rating']> = [
    'dead',
    'chill',
    'buzzing',
    'electric',
  ]

  for (let i = 0; i < count; i++) {
    const venueId = `venue-${i + 1}`
    const createdAt = new Date(nowMs - ((i % 30) + 1) * 60_000).toISOString()
    pulses.push({
      venue_id: venueId,
      created_at: createdAt,
      energy_rating: ratings[i % ratings.length],
    })
    if (i % 2 === 0) {
      for (let c = 0; c < (i % 5) + 1; c++) {
        presence.push({
          venue_id: venueId,
          last_seen_at: new Date(nowMs - (c + 1) * 60_000).toISOString(),
        })
      }
    }
  }

  return { pulses, presence }
}

describe('GET /api/wait-time/recompute', () => {
  const originalEnv = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    SUPABASE_SERVICE_KEY: process.env.SUPABASE_SERVICE_KEY,
    CRON_SECRET: process.env.CRON_SECRET,
  }
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    process.env.SUPABASE_URL = 'https://example.supabase.co'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key'
    delete process.env.SUPABASE_SERVICE_KEY
    delete process.env.CRON_SECRET
    globalThis.__waitTimeCache = new Map()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    globalThis.__waitTimeCache = new Map()
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    vi.restoreAllMocks()
  })

  it('batches 50 active venues into exactly 3 HTTP calls with identical wait-time output', async () => {
    const nowMs = Date.now()
    const { pulses, presence } = makeFixtures(50, nowMs)
    const calls: Array<{ url: string; method: string; headers?: HeadersInit; body?: string }> = []

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      calls.push({
        url,
        method,
        headers: init?.headers,
        body: typeof init?.body === 'string' ? init.body : undefined,
      })

      if (url.includes('/rest/v1/pulses')) {
        return jsonResponse(pulses)
      }
      if (url.includes('/rest/v1/presence')) {
        const requestedIds = new Set(extractInVenueIds(url))
        return jsonResponse(presence.filter((p) => requestedIds.has(p.venue_id)))
      }
      if (url.includes('/rest/v1/venue_wait_times') && method === 'POST') {
        return jsonResponse(null, true, 201)
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`)
    }) as typeof fetch

    const { res, state } = makeResponse()
    await handler({ method: 'GET' }, res)

    expect(state.status).toBe(200)
    expect(state.body).toEqual({ ok: true, updated: 50 })
    expect(calls).toHaveLength(3)
    expect(calls[0].method).toBe('GET')
    expect(calls[0].url).toContain('/rest/v1/pulses?')
    expect(calls[1].method).toBe('GET')
    expect(calls[1].url).toContain('/rest/v1/presence?venue_id=in.(')
    expect(calls[1].url).toContain('select=venue_id,last_seen_at')
    expect(calls[2].method).toBe('POST')
    expect(calls[2].url).toBe('https://example.supabase.co/rest/v1/venue_wait_times')
    expect((calls[2].headers as Record<string, string>)['Prefer']).toBe('return=minimal')

    const postedRows = JSON.parse(calls[2].body ?? '[]') as PersistedWaitTimeRow[]
    expect(postedRows).toHaveLength(50)

    const cache = globalThis.__waitTimeCache!
    expect(cache.size).toBe(50)

    for (let i = 0; i < 50; i++) {
      const venueId = `venue-${i + 1}`
      const expected = estimateWaitTime({
        pulses: pulses
          .filter((p) => p.venue_id === venueId)
          .map((p) => ({ createdAt: p.created_at, energyRating: p.energy_rating })),
        checkIns: presence
          .filter((c) => c.venue_id === venueId)
          .map((c) => ({ createdAt: c.last_seen_at })),
      })

      const posted = postedRows.find((r) => r.venue_id === venueId)
      expect(posted).toBeDefined()
      expect(posted?.estimated_minutes).toBe(expected.estimatedMinutes)
      expect(posted?.confidence).toBe(expected.confidence)
      expect(posted?.sample_size).toBe(expected.sampleSize)

      const cached = cache.get(venueId)
      expect(cached).toBeDefined()
      expect(cached?.estimatedMinutes).toBe(expected.estimatedMinutes)
      expect(cached?.confidence).toBe(expected.confidence)
      expect(cached?.sampleSize).toBe(expected.sampleSize)
    }
  })

  it('uses bounded chunks (100 presence IDs, 200 insert rows) for 250 active venues', async () => {
    const nowMs = Date.now()
    const { pulses, presence } = makeFixtures(250, nowMs)
    const presenceChunkSizes: number[] = []
    const insertChunkSizes: number[] = []
    let pulsesCalls = 0

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'

      if (url.includes('/rest/v1/pulses')) {
        pulsesCalls++
        return jsonResponse(pulses)
      }
      if (url.includes('/rest/v1/presence')) {
        const ids = extractInVenueIds(url)
        presenceChunkSizes.push(ids.length)
        const idSet = new Set(ids)
        return jsonResponse(presence.filter((p) => idSet.has(p.venue_id)))
      }
      if (url.includes('/rest/v1/venue_wait_times') && method === 'POST') {
        const rows = JSON.parse(String(init?.body ?? '[]')) as PersistedWaitTimeRow[]
        insertChunkSizes.push(rows.length)
        return jsonResponse(null, true, 201)
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`)
    }) as typeof fetch

    const { res, state } = makeResponse()
    await handler({ method: 'GET' }, res)

    expect(state.status).toBe(200)
    expect(state.body).toEqual({ ok: true, updated: 250 })
    expect(pulsesCalls).toBe(1)
    expect(presenceChunkSizes).toEqual([100, 100, 50])
    expect(insertChunkSizes).toEqual([200, 50])
    expect(globalThis.__waitTimeCache?.size).toBe(250)
  })

  it('encodes special characters in venue IDs for PostgREST in.(...) filters', async () => {
    const nowIso = new Date().toISOString()
    const specialIds = ['venue-plain', 'venue,comma', 'venue(paren)', 'venue&amp=1']
    const pulses: PulseFixture[] = specialIds.map((id) => ({
      venue_id: id,
      created_at: nowIso,
      energy_rating: 'electric',
    }))
    let presenceUrl = ''

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/rest/v1/pulses')) {
        return jsonResponse(pulses)
      }
      if (url.includes('/rest/v1/presence')) {
        presenceUrl = url
        return jsonResponse(
          specialIds.map((id) => ({ venue_id: id, last_seen_at: nowIso })),
        )
      }
      if (url.includes('/rest/v1/venue_wait_times') && init?.method === 'POST') {
        return jsonResponse(null, true, 201)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as typeof fetch

    const { res, state } = makeResponse()
    await handler({ method: 'GET' }, res)

    expect(state.status).toBe(200)
    expect(state.body).toEqual({ ok: true, updated: specialIds.length })
    expect(presenceUrl).toContain(encodeURIComponent('"venue,comma"'))
    expect(presenceUrl).toContain(encodeURIComponent('"venue(paren)"'))
    expect(presenceUrl).toContain(encodeURIComponent('venue&amp=1'))
    for (const id of specialIds) {
      expect(globalThis.__waitTimeCache?.get(id)?.sampleSize).toBe(2)
    }
  })

  it('skips presence and insert requests when there are no active venues', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/rest/v1/pulses')) {
        return jsonResponse([])
      }
      throw new Error(`Should not have fetched ${url}`)
    })
    globalThis.fetch = fetchMock as typeof fetch

    const { res, state } = makeResponse()
    await handler({ method: 'GET' }, res)

    expect(state.status).toBe(200)
    expect(state.body).toEqual({ ok: true, updated: 0 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('continues when a presence chunk or insert chunk fails and still updates cache', async () => {
    const nowMs = Date.now()
    const { pulses, presence } = makeFixtures(250, nowMs)
    let presenceAttempt = 0
    let insertAttempt = 0

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/rest/v1/pulses')) {
        return jsonResponse(pulses)
      }
      if (url.includes('/rest/v1/presence')) {
        presenceAttempt++
        if (presenceAttempt === 1) {
          throw new Error('presence chunk 1 network error')
        }
        const idSet = new Set(extractInVenueIds(url))
        return jsonResponse(presence.filter((p) => idSet.has(p.venue_id)))
      }
      if (url.includes('/rest/v1/venue_wait_times') && init?.method === 'POST') {
        insertAttempt++
        if (insertAttempt === 1) {
          throw new Error('insert chunk 1 network error')
        }
        return jsonResponse(null, true, 201)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as typeof fetch

    const { res, state } = makeResponse()
    await handler({ method: 'GET' }, res)

    expect(state.status).toBe(200)
    expect(state.body).toEqual({ ok: true, updated: 250 })
    expect(presenceAttempt).toBe(3)
    expect(insertAttempt).toBe(2)
    expect(globalThis.__waitTimeCache?.size).toBe(250)
    // Venue in the failed presence chunk still gets pulse-only estimate.
    expect(globalThis.__waitTimeCache?.get('venue-1')?.sampleSize).toBe(1)
    // Venue in a succeeding presence chunk includes both pulse and presence check-ins.
    const venue101ExpectedPresence = presence.filter((p) => p.venue_id === 'venue-101').length
    expect(globalThis.__waitTimeCache?.get('venue-101')?.sampleSize).toBe(
      1 + venue101ExpectedPresence,
    )
  })

  it('preserves auth, OPTIONS, and method checks', async () => {
    process.env.CRON_SECRET = 'secret-123'

    const opt = makeResponse()
    await handler({ method: 'OPTIONS' }, opt.res)
    expect(opt.state.status).toBe(200)
    expect(opt.state.ended).toBe(true)

    const badMethod = makeResponse()
    await handler({ method: 'POST' }, badMethod.res)
    expect(badMethod.state.status).toBe(405)

    const unauth = makeResponse()
    await handler({ method: 'GET' }, unauth.res)
    expect(unauth.state.status).toBe(401)
  })

  it('reduces 100 active venues from 201 HTTP calls to 3 and runs under 100 ms at 20 ms RTT', async () => {
    const venueCount = 100
    const rttMs = 20
    const nowMs = Date.now()
    const { pulses, presence } = makeFixtures(venueCount, nowMs)
    const unbatchedCallCount = 2 * venueCount + 1
    let batchedCallCount = 0

    const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      batchedCallCount++
      await delay(rttMs)
      const url = String(input)
      if (url.includes('/rest/v1/pulses')) {
        return jsonResponse(pulses)
      }
      if (url.includes('/rest/v1/presence')) {
        const idSet = new Set(extractInVenueIds(url))
        return jsonResponse(presence.filter((p) => idSet.has(p.venue_id)))
      }
      if (url.includes('/rest/v1/venue_wait_times') && init?.method === 'POST') {
        return jsonResponse(null, true, 201)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as typeof fetch

    const startMs = performance.now()
    const { res, state } = makeResponse()
    await handler({ method: 'GET' }, res)
    const elapsedMs = performance.now() - startMs

    expect(state.status).toBe(200)
    expect(state.body).toEqual({ ok: true, updated: venueCount })
    expect(unbatchedCallCount).toBe(201)
    expect(batchedCallCount).toBe(3)
    expect(elapsedMs).toBeLessThan(100)
  })
})
