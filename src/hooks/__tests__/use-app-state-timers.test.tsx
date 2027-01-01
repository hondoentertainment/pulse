// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, render } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Pulse, Venue } from '@/lib/types'

const STABLE_LOCATION = { lat: 47.6062, lng: -122.3321, accuracy: 10, heading: undefined }
const STABLE_VENUES: Venue[] = [
  {
    id: 'venue-1',
    name: 'Test Lounge',
    category: 'nightlife',
    location: { lat: 47.6062, lng: -122.3321, address: '123 Pike St' },
    pulseScore: 50,
    scoreVelocity: 0,
    verifiedCheckInCount: 0,
  },
]
const STABLE_CATALOG = { key: 'seattle', venues: STABLE_VENUES, usedFallback: false }
const STABLE_EVENTS: never[] = []

const mocks = vi.hoisted(() => ({
  trackPerformance: vi.fn(),
  trackEvent: vi.fn(),
  trackError: vi.fn(),
}))

vi.mock('@github/spark/hooks', () => ({
  useKV: (_key: string, initial: unknown) => [initial, vi.fn()],
}))

vi.mock('@/hooks/use-supabase-auth', () => ({
  useSupabaseAuth: () => ({ profile: null, session: null }),
}))

vi.mock('@/hooks/use-realtime-location', () => ({
  useRealtimeLocation: () => ({
    location: STABLE_LOCATION,
    error: undefined,
    isTracking: false,
  }),
}))

vi.mock('@/hooks/use-realtime-subscription', () => ({
  useRealtimeSubscription: vi.fn(),
}))

vi.mock('@/hooks/use-venue-surge-tracker', () => ({
  useVenueSurgeTracker: vi.fn(),
}))

vi.mock('@/hooks/use-unit-preference', () => ({
  useUnitPreference: () => ({ unitSystem: 'imperial' as const }),
}))

vi.mock('@/hooks/use-notification-settings', () => ({
  useNotificationSettings: () => ({ settings: { trendingVenues: false } }),
}))

vi.mock('@/lib/city-catalog', () => ({
  loadCityCatalog: vi.fn(async () => STABLE_CATALOG),
}))

vi.mock('@/lib/server-api', () => ({
  fetchEventsFromApi: vi.fn(async () => STABLE_EVENTS),
}))

vi.mock('@/lib/supabase', () => ({
  hasSupabaseConfig: false,
  supabase: {},
}))

vi.mock('@/lib/data', () => ({
  USE_SUPABASE_BACKEND: false,
  hasSupabaseEnv: () => false,
  FollowData: {},
  PulseData: {},
  VenueFollowData: {},
}))

vi.mock('@/lib/analytics', () => ({
  trackEvent: mocks.trackEvent,
  trackError: mocks.trackError,
  trackPerformance: mocks.trackPerformance,
}))

vi.mock('@/lib/accessibility', () => ({
  initHighContrast: vi.fn(),
}))

vi.mock('@/lib/feature-flags', () => ({
  isFeatureEnabled: () => false,
}))

import { AppStateProvider, useAppState, useHashtags } from '../use-app-state'

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  })
}

function makeSamplePulse(): Pulse {
  const now = new Date()
  return {
    id: 'pulse-1',
    userId: 'guest-browse',
    venueId: 'venue-1',
    photos: [],
    energyRating: 'buzzing',
    caption: 'Great vibe',
    hashtags: [],
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 90 * 60 * 1000).toISOString(),
    reactions: { fire: [], eyes: [], skull: [], lightning: [] },
    views: 0,
  }
}

function countVenueScoreScans() {
  return mocks.trackPerformance.mock.calls.filter(
    (call) => call[0] === 'venue_score_refresh_count',
  ).length
}

describe('AppStateProvider hashtag isolation and timer gating', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.trackPerformance.mockClear()
    setDocumentHidden(false)
  })

  afterEach(() => {
    vi.useRealTimers()
    setDocumentHidden(false)
  })

  async function mountProvider(opts: { withPulse?: boolean; hidden?: boolean } = {}) {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    })
    let appConsumerRenders = 0
    let setPulsesRef: ((p: Pulse[]) => void) | null = null
    let setHashtagsRef: ReturnType<typeof useAppState>['setHashtags'] | null = null

    function AppConsumer() {
      const state = useAppState()
      appConsumerRenders += 1
      setPulsesRef = state.setPulses as (p: Pulse[]) => void
      setHashtagsRef = state.setHashtags
      return null
    }

    const view = render(
      <QueryClientProvider client={queryClient}>
        <AppStateProvider>
          <AppConsumer />
        </AppStateProvider>
      </QueryClientProvider>,
    )

    // Flush initial queries and effects
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })

    if (opts.withPulse && setPulsesRef) {
      await act(async () => {
        setPulsesRef!([makeSamplePulse()])
      })
    }

    setDocumentHidden(Boolean(opts.hidden))

    // Reset counters after initial hydration
    appConsumerRenders = 0
    mocks.trackPerformance.mockClear()

    return {
      getAppConsumerRenders: () => appConsumerRenders,
      setPulses: (p: Pulse[]) => setPulsesRef!(p),
      setHashtags: () => setHashtagsRef!,
      cleanup: () => {
        view.unmount()
        queryClient.clear()
      },
    }
  }

  it('causes 0 extra useAppState consumer renders and 0 venue scans over 60s and 600s when idle with no pulses', async () => {
    const harness = await mountProvider({ hidden: false, withPulse: false })

    // 60 seconds: 4 decay ticks, 12 venue ticks
    for (let elapsed = 0; elapsed < 60_000; elapsed += 5_000) {
      await act(async () => {
        vi.advanceTimersByTime(5_000)
      })
    }
    expect(harness.getAppConsumerRenders()).toBe(0)
    expect(countVenueScoreScans()).toBe(0)

    // Advance remaining 540 seconds (600 seconds total: 40 decay ticks, 120 venue ticks)
    for (let elapsed = 60_000; elapsed < 600_000; elapsed += 5_000) {
      await act(async () => {
        vi.advanceTimersByTime(5_000)
      })
    }
    expect(harness.getAppConsumerRenders()).toBe(0)
    expect(countVenueScoreScans()).toBe(0)

    harness.cleanup()
  })

  it('runs 0 venue scans while document.hidden is true even with pulses, and triggers a catch-up refresh on visibilitychange', async () => {
    const harness = await mountProvider({ hidden: true, withPulse: true })

    // 60 seconds while hidden
    for (let elapsed = 0; elapsed < 60_000; elapsed += 5_000) {
      await act(async () => {
        vi.advanceTimersByTime(5_000)
      })
    }
    expect(harness.getAppConsumerRenders()).toBe(0)
    expect(countVenueScoreScans()).toBe(0)

    // 600 seconds total while hidden
    for (let elapsed = 60_000; elapsed < 600_000; elapsed += 5_000) {
      await act(async () => {
        vi.advanceTimersByTime(5_000)
      })
    }
    expect(harness.getAppConsumerRenders()).toBe(0)
    expect(countVenueScoreScans()).toBe(0)

    // Switch tab back to visible -> triggers catch-up refresh
    setDocumentHidden(false)
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(countVenueScoreScans()).toBe(1)

    harness.cleanup()
  })

  it('does not trigger a catch-up refresh on visibilitychange when there are no pulses', async () => {
    const harness = await mountProvider({ hidden: true, withPulse: false })

    setDocumentHidden(false)
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(countVenueScoreScans()).toBe(0)

    harness.cleanup()
  })

  it('runs venue scans every 5 seconds when visible with active pulses', async () => {
    const harness = await mountProvider({ hidden: false, withPulse: true })

    for (let elapsed = 0; elapsed < 60_000; elapsed += 5_000) {
      await act(async () => {
        vi.advanceTimersByTime(5_000)
      })
    }
    expect(countVenueScoreScans()).toBe(12)

    harness.cleanup()
  })

  it('isolates hashtag updates to useHashtags consumers without re-rendering useAppState consumers', async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    })
    let appConsumerRenders = 0
    let hashtagConsumerRenders = 0
    let latestHashtagsLength = 0
    let setHashtagsFromAppState: ReturnType<typeof useAppState>['setHashtags'] | null = null

    function AppConsumer() {
      const { setHashtags } = useAppState()
      appConsumerRenders += 1
      setHashtagsFromAppState = setHashtags
      return null
    }

    function HashtagConsumer() {
      const { hashtags } = useHashtags()
      hashtagConsumerRenders += 1
      latestHashtagsLength = hashtags.length
      return null
    }

    const view = render(
      <QueryClientProvider client={queryClient}>
        <AppStateProvider>
          <AppConsumer />
          <HashtagConsumer />
        </AppStateProvider>
      </QueryClientProvider>,
    )

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(latestHashtagsLength).toBeGreaterThan(0)
    appConsumerRenders = 0
    hashtagConsumerRenders = 0

    // Updating hashtags via setHashtags from useAppState() updates HashtagConsumer only
    await act(async () => {
      setHashtagsFromAppState!((current) => [
        ...(current ?? []),
        {
          id: 'hashtag-custom-1',
          name: 'LateVibe',
          emoji: '✨',
          category: 'nightlife',
          vibeType: 'energetic',
          seeded: false,
          usageCount: 1,
          verifiedUsageCount: 1,
          decayScore: 80,
          createdAt: new Date().toISOString(),
        },
      ])
    })

    expect(hashtagConsumerRenders).toBe(1)
    expect(appConsumerRenders).toBe(0)

    // Advancing 15 seconds decays hashtags in HashtagConsumer without re-rendering AppConsumer
    await act(async () => {
      vi.advanceTimersByTime(15_000)
    })
    expect(hashtagConsumerRenders).toBe(2)
    expect(appConsumerRenders).toBe(0)

    // While hidden, 15-second decay ticks skip work even for HashtagConsumer
    setDocumentHidden(true)
    await act(async () => {
      vi.advanceTimersByTime(30_000)
    })
    expect(hashtagConsumerRenders).toBe(2)
    expect(appConsumerRenders).toBe(0)

    view.unmount()
    queryClient.clear()
  })
})
