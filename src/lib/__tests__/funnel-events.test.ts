// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from 'vitest'

const { vercelTrackMock } = vi.hoisted(() => ({
  vercelTrackMock: vi.fn(),
}))

vi.mock('@vercel/analytics', () => ({
  track: vercelTrackMock,
}))

import {
  FUNNEL_EVENT_NAMES,
  funnelActor,
  getFunnelSessionId,
  resetFunnelSessionForTests,
  stripAnalyticsPii,
  trackFunnel,
} from '../funnel-events'
import {
  REGISTERED_EVENTS,
  createVercelAnalyticsAdapter,
  getAnalyticsAdapter,
  resolveAdapter,
  setAnalyticsAdapter,
  track,
  type TrackedEvent,
} from '../observability/analytics'

describe('funnel events', () => {
  const captured: TrackedEvent[] = []

  beforeEach(() => {
    captured.length = 0
    vercelTrackMock.mockReset()
    window.history.replaceState({}, '', '/')
    resetFunnelSessionForTests()
    setAnalyticsAdapter({
      name: 'test',
      track(event) {
        captured.push(event)
      },
    })
  })

  it('registers all growth funnel event names', () => {
    expect(FUNNEL_EVENT_NAMES).toEqual([
      'guest_map_view',
      'venue_open',
      'auth_start',
      'auth_complete',
      'pulse_composer_start',
      'first_pulse_create',
      'share_completed',
      'install_prompt_shown',
      'install_completed',
    ])
    for (const name of FUNNEL_EVENT_NAMES) {
      expect(REGISTERED_EVENTS).toContain(name)
    }
  })

  it('distinguishes guest vs signed-in without PII', () => {
    expect(funnelActor({ hasSession: false, isPlaceholder: false })).toEqual({ guest: true })
    expect(funnelActor({ hasSession: true, isPlaceholder: false })).toEqual({ guest: false })
    expect(stripAnalyticsPii({
      guest: true,
      venueId: 'neumos',
      userId: 'secret-user',
      email: 'a@b.com',
      name: 'Alice',
      displayName: 'Alice B',
      fullName: 'Alice Bob',
      username: 'alice',
      extra: { phone: '555', venueId: 'neumos' },
    })).toEqual({
      guest: true,
      venueId: 'neumos',
      extra: { venueId: 'neumos' },
    })
  })

  it('fires all funnel stages with anonymous sessionId and without PII', () => {
    trackFunnel('guest_map_view', { guest: true, userId: 'should-not-leak' })
    trackFunnel('venue_open', { venueId: 'neumos', guest: true, userId: 'should-not-leak' })
    trackFunnel('auth_start', { guest: true, method: 'google', userId: 'should-not-leak' })
    trackFunnel('auth_complete', { guest: false, method: 'google', userId: 'should-not-leak' })
    trackFunnel('pulse_composer_start', { venueId: 'neumos', userId: 'should-not-leak' })
    trackFunnel('first_pulse_create', { venueId: 'neumos', guest: false, userId: 'should-not-leak' })
    trackFunnel('share_completed', { method: 'clipboard', contentType: 'venue', venueId: 'neumos', userId: 'should-not-leak' })
    trackFunnel('install_prompt_shown', { path: 'prompt', platform: 'android', surface: 'tonight', userId: 'should-not-leak' })
    trackFunnel('install_completed', { outcome: 'accepted', platform: 'android', userId: 'should-not-leak' })

    expect(captured.map((event) => event.name)).toEqual([
      'guest_map_view',
      'venue_open',
      'auth_start',
      'auth_complete',
      'pulse_composer_start',
      'first_pulse_create',
      'share_completed',
      'install_prompt_shown',
      'install_completed',
    ])

    const expectedSessionId = getFunnelSessionId()
    expect(expectedSessionId.length).toBeGreaterThan(0)

    for (const event of captured) {
      expect(event.props.sessionId).toBe(expectedSessionId)
      expect(event.props).not.toHaveProperty('userId')
      expect(JSON.stringify(event.props)).not.toMatch(/should-not-leak/)
    }
  })

  it('persists from and ref query parameters across navigation in the same session', () => {
    window.history.replaceState({}, '', '/venue/neumos?from=share&ref=friend42')
    trackFunnel('venue_open', { venueId: 'neumos', guest: true, fromShare: true })

    // Navigate to /auth without query parameters
    window.history.pushState({}, '', '/auth')
    trackFunnel('auth_start', { guest: true, method: 'google' })

    expect(captured).toHaveLength(2)
    expect(captured[0].props.from).toBe('share')
    expect(captured[0].props.ref).toBe('friend42')
    expect(captured[1].props.from).toBe('share')
    expect(captured[1].props.ref).toBe('friend42')
    expect(captured[1].props.sessionId).toBe(captured[0].props.sessionId)
  })

  it('falls back to in-memory sessionId when sessionStorage throws', () => {
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })

    const first = getFunnelSessionId()
    const second = getFunnelSessionId()

    expect(first).toBeTruthy()
    expect(second).toBe(first)

    getItemSpy.mockRestore()
    setItemSpy.mockRestore()
  })
})

describe('Vercel Analytics adapter and resolveAdapter', () => {
  beforeEach(() => {
    vercelTrackMock.mockReset()
    window.history.replaceState({}, '', '/')
    resetFunnelSessionForTests()
  })

  it('selects vercel adapter in production browser builds outside localhost when VITE_ANALYTICS_BACKEND is unset', () => {
    const adapter = resolveAdapter({
      backend: '',
      isDev: false,
      isTest: false,
      isBrowser: true,
      hostname: 'pulse.app',
    })
    setAnalyticsAdapter(adapter)

    expect(getAnalyticsAdapter().name).toBe('vercel')

    trackFunnel('venue_open', { venueId: 'neumos', guest: true })
    expect(vercelTrackMock).toHaveBeenCalledTimes(1)
    expect(vercelTrackMock).toHaveBeenCalledWith(
      'venue_open',
      expect.objectContaining({
        venueId: 'neumos',
        guest: true,
        sessionId: expect.any(String),
      }),
    )
  })

  it('selects console in dev and noop in test, SSR, localhost, and explicit noop', () => {
    expect(
      resolveAdapter({ backend: '', isDev: true, isTest: false, isBrowser: true, hostname: 'pulse.app' }).name,
    ).toBe('console')
    expect(
      resolveAdapter({ backend: '', isDev: false, isTest: true, isBrowser: true, hostname: 'pulse.app' }).name,
    ).toBe('noop')
    expect(
      resolveAdapter({ backend: '', isDev: false, isTest: false, isBrowser: false, hostname: 'pulse.app' }).name,
    ).toBe('noop')
    expect(
      resolveAdapter({ backend: '', isDev: false, isTest: false, isBrowser: true, hostname: 'localhost' }).name,
    ).toBe('noop')
    expect(
      resolveAdapter({ backend: '', isDev: false, isTest: false, isBrowser: true, hostname: '127.0.0.1' }).name,
    ).toBe('noop')
    expect(
      resolveAdapter({ backend: 'noop', isDev: false, isTest: false, isBrowser: true, hostname: 'pulse.app' }).name,
    ).toBe('noop')
  })

  it('flattens nested objects and omits unsupported values in createVercelAnalyticsAdapter', () => {
    setAnalyticsAdapter(createVercelAnalyticsAdapter())
    track('pulse_created', {
      pulseId: 'p-1',
      venueId: 'v-1',
      hasPhoto: true,
      hashtagCount: 2,
      extra: {
        nestedText: 'ok',
        nestedNum: 42,
        nestedBool: false,
        nestedNull: null,
        nestedArray: ['a', 'b'],
        nestedNaN: Number.NaN,
      },
    })

    expect(vercelTrackMock).toHaveBeenCalledTimes(1)
    const [eventName, props] = vercelTrackMock.mock.calls[0]
    expect(eventName).toBe('pulse_created')
    expect(props).toEqual({
      pulseId: 'p-1',
      venueId: 'v-1',
      hasPhoto: true,
      hashtagCount: 2,
      extra_nestedText: 'ok',
      extra_nestedNum: 42,
      extra_nestedBool: false,
    })
    for (const value of Object.values(props)) {
      expect(['string', 'number', 'boolean']).toContain(typeof value)
    }
  })

  it('swallows transport errors from @vercel/analytics track', () => {
    vercelTrackMock.mockImplementation(() => {
      throw new Error('blocked by adblocker')
    })
    setAnalyticsAdapter(createVercelAnalyticsAdapter())

    expect(() => {
      trackFunnel('guest_map_view', { guest: true })
    }).not.toThrow()
  })
})
