// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Notification, User } from '@/lib/types'
import { notificationsQueryKey } from '@/lib/data/notifications'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const SERVER_NOTIF_1 = '22222222-2222-4222-8222-222222222222'
const SERVER_NOTIF_2 = '33333333-3333-4333-8333-333333333333'

const mocks = vi.hoisted(() => ({
  authState: {
    profile: null as User | null,
    session: null as { access_token: string } | null,
    isLoading: false,
  },
  listMyNotifications: vi.fn<() => Promise<Notification[]>>(),
  markNotificationRead: vi.fn<(id: string) => Promise<void>>(),
  markAllNotificationsRead: vi.fn<() => Promise<void>>(),
  useRealtimeSubscription: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('@/hooks/use-supabase-auth', () => ({
  useSupabaseAuth: () => mocks.authState,
}))

vi.mock('@/hooks/use-realtime-subscription', () => ({
  useRealtimeSubscription: (...args: unknown[]) => mocks.useRealtimeSubscription(...args),
}))

vi.mock('@/hooks/use-local-preference', () => ({
  useLocalPreference: <T,>(_key: string, initial: T) => [initial, vi.fn()] as const,
}))

vi.mock('@/hooks/use-unit-preference', () => ({
  useUnitPreference: () => ({ unitSystem: 'imperial' as const }),
}))

vi.mock('@/hooks/use-notification-settings', () => ({
  useNotificationSettings: () => ({
    settings: {
      friendPulses: true,
      trendingVenues: false,
      groupReactions: true,
      groupFriendPulses: false,
      groupTrendingVenues: false,
    },
  }),
}))

vi.mock('@/hooks/use-realtime-location', () => ({
  useRealtimeLocation: () => ({ location: null, error: null, isTracking: false }),
}))

vi.mock('@/hooks/use-venue-surge-tracker', () => ({
  useVenueSurgeTracker: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({
  hasSupabaseConfig: true,
  supabase: {},
}))

vi.mock('@/lib/supabase-api', () => ({
  fetchPulsesFromSupabase: vi.fn(async () => []),
}))

vi.mock('@/lib/city-catalog', () => ({
  loadCityCatalog: vi.fn(async (key: string) => ({ key, venues: [], usedFallback: false })),
}))

vi.mock('@/lib/data/events', () => ({
  listCatalogEvents: vi.fn(async () => []),
}))

vi.mock('@/lib/auth-profile', () => ({
  fetchProfilesByIds: vi.fn(async () => []),
}))

vi.mock('@/lib/data', () => ({
  USE_SUPABASE_BACKEND: true,
  hasSupabaseEnv: () => false,
  VenueFollowData: { listMyVenueFollows: vi.fn(async () => []) },
  FollowData: { listFollowedUsers: vi.fn(async () => []) },
  PulseData: { listMyPulseReports: vi.fn(async () => []) },
  UserBlockData: { listMyBlocks: vi.fn(async () => []) },
  NotificationData: {
    listMyNotifications: () => mocks.listMyNotifications(),
    markNotificationRead: (id: string) => mocks.markNotificationRead(id),
    markAllNotificationsRead: () => mocks.markAllNotificationsRead(),
  },
}))

vi.mock('sonner', () => ({
  toast: {
    error: (...args: unknown[]) => mocks.toastError(...args),
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
  },
}))

import { AppStateProvider, useAppState } from '@/hooks/use-app-state'

function makeSignedInUser(): User {
  return {
    id: USER_ID,
    username: 'nightowl',
    friends: [],
    favoriteVenues: [],
    followedVenues: [],
    createdAt: '2026-01-01T00:00:00.000Z',
  }
}

function makeWrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <AppStateProvider>{children}</AppStateProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  mocks.authState = { profile: null, session: null, isLoading: false }
  mocks.listMyNotifications.mockReset()
  mocks.markNotificationRead.mockReset()
  mocks.markAllNotificationsRead.mockReset()
  mocks.useRealtimeSubscription.mockReset()
  mocks.toastError.mockReset()
  mocks.toastSuccess.mockReset()
})

describe('AppStateProvider notifications integration', () => {
  it('keeps notifications empty for guests without calling listMyNotifications and passes null userId to Realtime', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result } = renderHook(() => useAppState(), { wrapper: makeWrapper(client) })

    await waitFor(() => {
      expect(result.current.notifications).toEqual([])
    })
    expect(mocks.listMyNotifications).not.toHaveBeenCalled()
    expect(mocks.useRealtimeSubscription).toHaveBeenCalledWith(
      true,
      null,
      expect.objectContaining({ onFollowChange: expect.any(Function) }),
    )
  })

  it('hydrates server notifications on sign-in, caches under user-scoped key, and clears on sign-out', async () => {
    const serverRows: Notification[] = [
      {
        id: SERVER_NOTIF_1,
        userId: USER_ID,
        type: 'friend_pulse',
        pulseId: 'p-1',
        venueId: 'v-1',
        createdAt: '2026-12-31T01:00:00.000Z',
        read: false,
      },
    ]
    mocks.authState = {
      profile: makeSignedInUser(),
      session: { access_token: 'tok' },
      isLoading: false,
    }
    mocks.listMyNotifications.mockResolvedValue(serverRows)

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result, rerender } = renderHook(() => useAppState(), { wrapper: makeWrapper(client) })

    await waitFor(() => {
      expect(result.current.notifications).toHaveLength(1)
    })

    expect(mocks.listMyNotifications).toHaveBeenCalledTimes(1)
    expect(result.current.unreadNotificationCount).toBe(1)
    expect(client.getQueryData(notificationsQueryKey(USER_ID))).toEqual(serverRows)
    expect(mocks.useRealtimeSubscription).toHaveBeenCalledWith(
      true,
      USER_ID,
      expect.objectContaining({ onFollowChange: expect.any(Function) }),
    )

    // Sign out clears both local state and React Query cache
    mocks.authState = { profile: null, session: null, isLoading: false }
    rerender()

    await waitFor(() => {
      expect(result.current.notifications).toEqual([])
    })
    expect(result.current.unreadNotificationCount).toBe(0)
    expect(client.getQueryData(notificationsQueryKey(USER_ID))).toBeUndefined()
  })

  it('optimistically marks server and synthetic notifications read, skips server calls for synthetic IDs, and rolls back failed server writes', async () => {
    const serverRows: Notification[] = [
      {
        id: SERVER_NOTIF_1,
        userId: USER_ID,
        type: 'friend_pulse',
        pulseId: 'p-1',
        venueId: 'v-1',
        createdAt: '2026-12-31T02:00:00.000Z',
        read: false,
      },
      {
        id: SERVER_NOTIF_2,
        userId: USER_ID,
        type: 'pulse_reaction',
        pulseId: 'p-1',
        venueId: 'v-1',
        reactionType: 'fire',
        createdAt: '2026-12-31T01:00:00.000Z',
        read: false,
      },
    ]
    mocks.authState = {
      profile: makeSignedInUser(),
      session: { access_token: 'tok' },
      isLoading: false,
    }
    mocks.listMyNotifications.mockResolvedValue(serverRows)
    mocks.markNotificationRead.mockImplementation(async (id: string) => {
      if (id === SERVER_NOTIF_2) throw new Error('network error')
    })

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result } = renderHook(() => useAppState(), { wrapper: makeWrapper(client) })

    await waitFor(() => {
      expect(result.current.notifications).toHaveLength(2)
    })

    // Add a synthetic local-only surge notice
    act(() => {
      result.current.setNotifications((current) => [
        {
          id: 'notif-surge-v-2-1234',
          type: 'venue_surge',
          userId: 'system',
          venueId: 'v-2',
          createdAt: '2026-12-31T03:00:00.000Z',
          read: false,
        },
        ...(current ?? []),
      ])
    })

    await act(async () => {
      await result.current.markNotificationsRead([
        'notif-surge-v-2-1234',
        SERVER_NOTIF_1,
        SERVER_NOTIF_2,
      ])
    })

    // Synthetic ID skipped; server IDs called
    expect(mocks.markNotificationRead).toHaveBeenCalledTimes(2)
    expect(mocks.markNotificationRead).toHaveBeenCalledWith(SERVER_NOTIF_1)
    expect(mocks.markNotificationRead).toHaveBeenCalledWith(SERVER_NOTIF_2)

    // SERVER_NOTIF_1 and synthetic remain read; SERVER_NOTIF_2 rolled back to unread
    const byId = new Map((result.current.notifications ?? []).map((n) => [n.id, n]))
    expect(byId.get('notif-surge-v-2-1234')?.read).toBe(true)
    expect(byId.get(SERVER_NOTIF_1)?.read).toBe(true)
    expect(byId.get(SERVER_NOTIF_2)?.read).toBe(false)
    expect(mocks.toastError).toHaveBeenCalledTimes(1)
  })

  it('optimistically marks all read via markAllNotificationsRead and rolls back on failure', async () => {
    const serverRows: Notification[] = [
      {
        id: SERVER_NOTIF_1,
        userId: USER_ID,
        type: 'friend_pulse',
        pulseId: 'p-1',
        venueId: 'v-1',
        createdAt: '2026-12-31T02:00:00.000Z',
        read: false,
      },
    ]
    mocks.authState = {
      profile: makeSignedInUser(),
      session: { access_token: 'tok' },
      isLoading: false,
    }
    mocks.listMyNotifications.mockResolvedValue(serverRows)
    mocks.markAllNotificationsRead.mockRejectedValueOnce(new Error('offline'))

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result } = renderHook(() => useAppState(), { wrapper: makeWrapper(client) })

    await waitFor(() => {
      expect(result.current.notifications).toHaveLength(1)
    })

    await act(async () => {
      await result.current.markAllNotificationsRead()
    })

    expect(mocks.markAllNotificationsRead).toHaveBeenCalledTimes(1)
    expect(result.current.notifications?.[0].read).toBe(false)
    expect(mocks.toastError).toHaveBeenCalledTimes(1)
  })

  it('preserves cached notifications for offline fallback when listMyNotifications rejects', async () => {
    const cachedRows: Notification[] = [
      {
        id: SERVER_NOTIF_1,
        userId: USER_ID,
        type: 'friend_pulse',
        pulseId: 'p-1',
        venueId: 'v-1',
        createdAt: '2026-12-31T02:00:00.000Z',
        read: false,
      },
    ]
    mocks.authState = {
      profile: makeSignedInUser(),
      session: { access_token: 'tok' },
      isLoading: false,
    }
    mocks.listMyNotifications.mockRejectedValue(new Error('network unavailable'))

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(notificationsQueryKey(USER_ID), cachedRows)

    const { result } = renderHook(() => useAppState(), { wrapper: makeWrapper(client) })

    await waitFor(() => {
      expect(result.current.notifications).toHaveLength(1)
    })
    expect(result.current.notifications?.[0].id).toBe(SERVER_NOTIF_1)
  })
})
