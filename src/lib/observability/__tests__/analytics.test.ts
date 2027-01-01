// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://pulse-chi-nine.vercel.app/" }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const vercelTrackMock = vi.hoisted(() => vi.fn())

vi.mock('@vercel/analytics', () => ({
  track: vercelTrackMock,
}))

import {
  clearSuperProps,
  consoleAdapter,
  identify,
  isLocalPreviewHost,
  noopAdapter,
  resolveAdapter,
  serializeVercelProps,
  setAnalyticsAdapter,
  track,
  vercelAdapter,
  type AnalyticsAdapter,
} from '../analytics'
import { trackFunnel } from '../../funnel-events'

describe('observability analytics', () => {
  beforeEach(() => {
    vercelTrackMock.mockReset()
    clearSuperProps()
    setAnalyticsAdapter(noopAdapter)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  describe('resolveAdapter', () => {
    it('returns vercelAdapter in production builds when VITE_ANALYTICS_BACKEND is unset', () => {
      const adapter = resolveAdapter({
        backend: undefined,
        isDev: false,
        isTest: false,
        isBrowser: true,
      })
      expect(adapter).toBe(vercelAdapter)
      expect(adapter.name).toBe('vercel')
    })

    it('returns consoleAdapter in dev when VITE_ANALYTICS_BACKEND is unset', () => {
      const adapter = resolveAdapter({
        backend: undefined,
        isDev: true,
        isTest: false,
        isBrowser: true,
      })
      expect(adapter).toBe(consoleAdapter)
    })

    it('returns noopAdapter in test or SSR when VITE_ANALYTICS_BACKEND is unset', () => {
      expect(
        resolveAdapter({ backend: undefined, isDev: false, isTest: true, isBrowser: true }),
      ).toBe(noopAdapter)
      expect(
        resolveAdapter({ backend: undefined, isDev: false, isTest: false, isBrowser: false }),
      ).toBe(noopAdapter)
    })

    it('respects explicit backend overrides', () => {
      expect(resolveAdapter({ backend: 'posthog', isDev: false, isTest: false }).name).toBe(
        'posthog',
      )
      expect(resolveAdapter({ backend: 'amplitude', isDev: false, isTest: false }).name).toBe(
        'amplitude',
      )
      expect(resolveAdapter({ backend: 'vercel', isDev: true, isTest: true })).toBe(vercelAdapter)
      expect(resolveAdapter({ backend: 'console', isDev: false, isTest: true })).toBe(
        consoleAdapter,
      )
      expect(resolveAdapter({ backend: 'noop', isDev: false, isTest: false })).toBe(noopAdapter)
    })

    it('reads VITE_ANALYTICS_BACKEND from import.meta.env', () => {
      vi.stubEnv('VITE_ANALYTICS_BACKEND', 'posthog')
      expect(resolveAdapter().name).toBe('posthog')
      vi.stubEnv('VITE_ANALYTICS_BACKEND', 'amplitude')
      expect(resolveAdapter().name).toBe('amplitude')
      vi.stubEnv('VITE_ANALYTICS_BACKEND', 'vercel')
      expect(resolveAdapter()).toBe(vercelAdapter)
    })
  })

  describe('serializeVercelProps', () => {
    it('keeps scalar values, drops undefined/nested/non-finite values, and truncates long strings', () => {
      const long = 'a'.repeat(300)
      const result = serializeVercelProps({
        str: 'ok',
        long,
        num: 42,
        badNum: Number.NaN,
        infNum: Number.POSITIVE_INFINITY,
        bool: true,
        nil: null,
        undef: undefined,
        nested: { a: 1 },
        arr: ['x', 'y'],
      })

      expect(result).toEqual({
        str: 'ok',
        long: 'a'.repeat(255),
        num: 42,
        bool: true,
        nil: null,
      })
      expect(result).not.toHaveProperty('undef')
      expect(result).not.toHaveProperty('nested')
      expect(result).not.toHaveProperty('arr')
      expect(result).not.toHaveProperty('badNum')
      expect(result).not.toHaveProperty('infNum')
    })
  })

  describe('vercelAdapter', () => {
    it('forwards all four trackFunnel events to @vercel/analytics with PII stripped and nested objects omitted', () => {
      setAnalyticsAdapter(vercelAdapter)
      identify('opaque-user-123')

      trackFunnel('guest_map_view', {
        guest: true,
        userId: 'leak-id',
        extra: { email: 'a@b.com', nested: { foo: 'bar' } },
      })
      trackFunnel('venue_open', {
        venueId: 'neumos',
        guest: true,
        fromShare: true,
        userId: 'leak-id',
      })
      trackFunnel('auth_start', {
        guest: true,
        method: 'google',
        userId: 'leak-id',
      })
      trackFunnel('first_pulse_create', {
        venueId: 'neumos',
        guest: false,
        userId: 'leak-id',
      })

      expect(vercelTrackMock).toHaveBeenCalledTimes(4)
      expect(vercelTrackMock).toHaveBeenNthCalledWith(1, 'guest_map_view', { guest: true })
      expect(vercelTrackMock).toHaveBeenNthCalledWith(2, 'venue_open', {
        venueId: 'neumos',
        guest: true,
        fromShare: true,
      })
      expect(vercelTrackMock).toHaveBeenNthCalledWith(3, 'auth_start', {
        guest: true,
        method: 'google',
      })
      expect(vercelTrackMock).toHaveBeenNthCalledWith(4, 'first_pulse_create', {
        venueId: 'neumos',
        guest: false,
      })

      for (const [, props] of vercelTrackMock.mock.calls) {
        expect(props).not.toHaveProperty('userId')
        expect(props).not.toHaveProperty('email')
        expect(props).not.toHaveProperty('extra')
      }
    })

    it('never throws when @vercel/analytics track throws', () => {
      vercelTrackMock.mockImplementation(() => {
        throw new Error('transport down')
      })
      setAnalyticsAdapter(vercelAdapter)

      expect(() => trackFunnel('guest_map_view', { guest: true })).not.toThrow()
    })

    it('suppresses external analytics on localhost and 127.0.0.1 preview hosts', () => {
      expect(isLocalPreviewHost('localhost')).toBe(true)
      expect(isLocalPreviewHost('127.0.0.1')).toBe(true)
      expect(isLocalPreviewHost('pulse-chi-nine.vercel.app')).toBe(false)

      vi.stubGlobal('window', { location: { hostname: 'localhost' } })
      vercelAdapter.track({
        name: 'guest_map_view',
        props: { guest: true },
        timestamp: Date.now(),
      })
      vi.stubGlobal('window', { location: { hostname: '127.0.0.1' } })
      vercelAdapter.track({
        name: 'guest_map_view',
        props: { guest: true },
        timestamp: Date.now(),
      })

      expect(vercelTrackMock).not.toHaveBeenCalled()
    })
  })

  describe('identify', () => {
    it('sets userId superProp and calls adapter.identify on sign-in, and clears userId on sign-out', () => {
      const identifySpy = vi.fn()
      const trackSpy = vi.fn()
      const adapter: AnalyticsAdapter = {
        name: 'spy',
        identify: identifySpy,
        track: trackSpy,
      }
      setAnalyticsAdapter(adapter)

      identify('user-uuid-1')
      expect(identifySpy).toHaveBeenCalledWith('user-uuid-1', undefined)

      track('pulse_viewed', { pulseId: 'p1', feed: 'video', position: 0 })
      expect(trackSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          name: 'pulse_viewed',
          props: expect.objectContaining({ userId: 'user-uuid-1', feed: 'video' }),
        }),
      )

      identify(null)
      expect(identifySpy).toHaveBeenCalledTimes(1)

      track('pulse_viewed', { pulseId: 'p2', feed: 'video', position: 1 })
      const lastEvent = trackSpy.mock.calls[trackSpy.mock.calls.length - 1]?.[0]
      expect(lastEvent.props).not.toHaveProperty('userId')
    })
  })
})
