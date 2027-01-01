import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VenueEvent } from '../events'

const { getSessionMock } = vi.hoisted(() => ({
  getSessionMock: vi.fn(),
}))

vi.mock('../supabase', () => ({
  supabase: {
    auth: {
      getSession: getSessionMock,
    },
  },
}))

import { fetchEventsFromApi, postEventToApi } from '../server-api'

const sampleEvent: VenueEvent = {
  id: 'evt-1',
  venueId: 'venue-1',
  createdByUserId: 'user-1',
  title: 'Rooftop DJ Set',
  description: 'Sunset grooves',
  category: 'dj_set',
  startTime: '2026-12-29T20:00:00.000Z',
  endTime: '2026-12-30T00:00:00.000Z',
  rsvps: {},
  createdAt: '2026-12-29T18:00:00.000Z',
}

describe('server-api', () => {
  beforeEach(() => {
    getSessionMock.mockReset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('attaches Authorization Bearer header in postEventToApi when a session exists', async () => {
    getSessionMock.mockResolvedValue({
      data: { session: { access_token: 'test-access-token' } },
    })
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: sampleEvent }), { status: 201 }),
    )

    const ok = await postEventToApi(sampleEvent)
    expect(ok).toBe(true)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('/api/events')
    expect(init?.method).toBe('POST')
    expect(init?.headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer test-access-token',
    })
  })

  it('omits Authorization header in postEventToApi when signed out', async () => {
    getSessionMock.mockResolvedValue({
      data: { session: null },
    })
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
    )

    const ok = await postEventToApi(sampleEvent)
    expect(ok).toBe(false)

    const [, init] = fetchSpy.mock.calls[0]
    expect(init?.headers).toEqual({
      'Content-Type': 'application/json',
    })
  })

  it('fetches events from /api/events', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: [sampleEvent] }), { status: 200 }),
    )

    const events = await fetchEventsFromApi()
    expect(events).toEqual([sampleEvent])
  })
})
