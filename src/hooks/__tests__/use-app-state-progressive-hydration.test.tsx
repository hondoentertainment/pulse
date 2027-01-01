// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Venue } from '@/lib/types'

const mocks = vi.hoisted(() => {
  const scheduledCallbacks: Array<{ cb: () => void; cancel: ReturnType<typeof vi.fn> }> = []
  return {
    scheduledCallbacks,
    loadCityCatalog: vi.fn(),
    scheduleAllSeattleRelease: vi.fn((cb: () => void) => {
      const cancel = vi.fn()
      scheduledCallbacks.push({ cb, cancel })
      return cancel
    }),
  }
})

vi.mock('@/lib/supabase', () => ({
  hasSupabaseConfig: false,
  hasPlaceholderCredentials: () => true,
  supabase: {
    functions: { invoke: vi.fn() },
  },
}))

vi.mock('@/lib/city-catalog', () => ({
  loadCityCatalog: mocks.loadCityCatalog,
}))

vi.mock('@/lib/cold-start', async () => {
  const actual = await vi.importActual<typeof import('@/lib/cold-start')>('@/lib/cold-start')
  return {
    ...actual,
    scheduleAllSeattleRelease: mocks.scheduleAllSeattleRelease,
  }
})

vi.mock('@/hooks/use-supabase-auth', () => ({
  useSupabaseAuth: () => ({
    profile: null,
    session: null,
    user: null,
    isLoading: false,
    isPlaceholder: true,
  }),
}))

vi.mock('@/hooks/use-realtime-subscription', () => ({
  useRealtimeSubscription: vi.fn(),
}))

vi.mock('@/hooks/use-realtime-location', () => ({
  useRealtimeLocation: () => ({
    location: null,
    error: null,
    isTracking: false,
  }),
}))

vi.mock('@/hooks/use-unit-preference', () => ({
  useUnitPreference: () => ({ unitSystem: 'imperial' }),
}))

vi.mock('@/hooks/use-notification-settings', () => ({
  useNotificationSettings: () => ({ settings: { trendingVenues: false } }),
}))

vi.mock('@/hooks/use-venue-surge-tracker', () => ({
  useVenueSurgeTracker: vi.fn(),
}))

vi.mock('@/lib/server-api', () => ({
  fetchEventsFromApi: vi.fn(async () => []),
}))

import { AppStateProvider, useAppState } from '../use-app-state'

function makeWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <AppStateProvider>{children}</AppStateProvider>
    </QueryClientProvider>
  )
}

function makeVenue(partial: Partial<Venue> & Pick<Venue, 'id' | 'name'>): Venue {
  return {
    city: 'Seattle',
    state: 'WA',
    location: { lat: 47.6145, lng: -122.3205, address: '925 E Pike St, Seattle, WA' },
    pulseScore: 0,
    ...partial,
  }
}

describe('AppStateProvider progressive hydration', () => {
  beforeEach(() => {
    window.localStorage.clear()
    mocks.scheduledCallbacks.length = 0
    mocks.loadCityCatalog.mockReset()
    mocks.scheduleAllSeattleRelease.mockClear()
  })

  it('seeds curated launch venues immediately, merges server scores first, and releases deferred OSM rows after idle', async () => {
    let resolveCatalog!: (value: { key: 'seattle'; venues: Venue[]; usedFallback: boolean }) => void
    mocks.loadCityCatalog.mockImplementation(
      () => new Promise((resolve) => {
        resolveCatalog = resolve
      }),
    )

    const { result } = renderHook(() => useAppState(), { wrapper: makeWrapper() })

    // Curated launch venues are available synchronously on first render before loadCityCatalog resolves.
    expect(result.current.venues).toBeDefined()
    expect((result.current.venues ?? []).length).toBeGreaterThanOrEqual(25)
    expect((result.current.venues ?? []).every((v) => v.inventorySource === 'curated-seed')).toBe(true)

    const curatedLive = makeVenue({
      id: 'venue-1',
      name: 'Neumos',
      pulseScore: 86,
      seeded: true,
      inventorySource: 'curated-seed',
    })
    const deferredOsm = makeVenue({
      id: 'osm-99',
      name: 'Deferred OSM Room',
      pulseScore: 0,
      seeded: true,
      inventorySource: 'osm',
    })

    act(() => {
      resolveCatalog({
        key: 'seattle',
        venues: [curatedLive, deferredOsm],
        usedFallback: false,
      })
    })

    await waitFor(() => {
      expect(mocks.scheduleAllSeattleRelease).toHaveBeenCalledTimes(1)
    })

    // Curated venue receives live server score immediately while deferred OSM row waits for idle.
    expect(result.current.venues?.map((v) => v.id)).toEqual(['venue-1'])
    expect(result.current.venues?.[0].pulseScore).toBe(86)

    // Release deferred OSM rows when idle fires.
    act(() => {
      mocks.scheduledCallbacks[0].cb()
    })

    expect(result.current.venues?.map((v) => v.id)).toEqual(['venue-1', 'osm-99'])
  })

  it('cancels pending idle release callback on unmount', async () => {
    mocks.loadCityCatalog.mockResolvedValue({
      key: 'seattle',
      venues: [
        makeVenue({ id: 'venue-1', name: 'Neumos', seeded: true, inventorySource: 'curated-seed' }),
        makeVenue({ id: 'osm-99', name: 'Deferred OSM Room', seeded: true, inventorySource: 'osm' }),
      ],
      usedFallback: false,
    })

    const { unmount } = renderHook(() => useAppState(), { wrapper: makeWrapper() })

    await waitFor(() => {
      expect(mocks.scheduleAllSeattleRelease).toHaveBeenCalledTimes(1)
    })

    unmount()
    expect(mocks.scheduledCallbacks[0].cancel).toHaveBeenCalledTimes(1)
  })
})
