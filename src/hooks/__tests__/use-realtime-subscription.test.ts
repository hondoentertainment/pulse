// @vitest-environment jsdom
import { renderHook, act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Notification, Pulse, Venue } from '@/lib/types'
import { CITY_CATALOG_QUERY_KEY } from '@/lib/city-catalog-cache'

type PostgresFilter = {
  event: string
  schema: string
  table: string
  filter?: string
}

type ChangeHandler = (payload: {
  eventType: 'INSERT' | 'UPDATE' | 'DELETE'
  new: Record<string, unknown>
  old: Record<string, unknown>
}) => void

interface RegisteredListener {
  filter: PostgresFilter
  handler: ChangeHandler
}

const mocks = vi.hoisted(() => {
  const listeners: RegisteredListener[] = []
  const subscribe = vi.fn()
  const unsubscribe = vi.fn()
  const channelObj = {
    on: vi.fn((_type: string, filter: PostgresFilter, handler: ChangeHandler) => {
      listeners.push({ filter, handler })
      return channelObj
    }),
    subscribe: vi.fn(() => {
      subscribe()
      return channelObj
    }),
    unsubscribe,
  }
  const channel = vi.fn(() => channelObj)
  return {
    listeners,
    subscribe,
    unsubscribe,
    channelObj,
    channel,
  }
})

vi.mock('@/lib/supabase', () => ({
  supabase: {
    channel: mocks.channel,
  },
}))

vi.mock('@/lib/analytics', () => ({
  trackPerformance: vi.fn(),
}))

vi.mock('@/lib/observability/analytics', () => ({
  track: vi.fn(),
}))

vi.mock('@/lib/observability/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))

vi.mock('@/lib/sentry-bridge', () => ({
  breadcrumb: vi.fn(),
}))

import { useRealtimeSubscription, type FollowRealtimeChange } from '@/hooks/use-realtime-subscription'
import { queryClient } from '@/lib/query-client'
import { reactionBatcher, presenceBatcher, pulseBatcher } from '@/lib/realtime-batcher'
import { notificationsQueryKey } from '@/lib/data/notifications'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const NOTIF_ID_1 = '22222222-2222-4222-8222-222222222222'
const NOTIF_ID_2 = '33333333-3333-4333-8333-333333333333'

function findListener(table: string, event?: string): RegisteredListener {
  const match = mocks.listeners.find(
    (item) => item.filter.table === table && (!event || item.filter.event === event),
  )
  if (!match) {
    throw new Error(`Listener not found for table=${table} event=${event ?? '*'}`)
  }
  return match
}

beforeEach(() => {
  mocks.listeners.length = 0
  mocks.channel.mockClear()
  mocks.channelObj.on.mockClear()
  mocks.channelObj.subscribe.mockClear()
  mocks.subscribe.mockClear()
  mocks.unsubscribe.mockClear()
  queryClient.clear()
})

afterEach(() => {
  pulseBatcher.stop()
  reactionBatcher.stop()
  presenceBatcher.stop()
})

describe('useRealtimeSubscription', () => {
  it('subscribes to all 10 published Realtime tables when signed in and cleans up on unmount or user change', () => {
    const { rerender, unmount } = renderHook(
      ({ userId }: { userId?: string | null }) => useRealtimeSubscription(true, userId),
      { initialProps: { userId: USER_ID } },
    )

    const subscribedTables = new Set(mocks.listeners.map((l) => l.filter.table))
    expect(subscribedTables).toEqual(
      new Set([
        'pulses',
        'venues',
        'venue_live_reports',
        'venue_live_aggregates',
        'notifications',
        'reactions',
        'pulse_reactions',
        'check_ins',
        'presence',
        'follows',
      ]),
    )

    const notifListener = findListener('notifications')
    expect(notifListener.filter.filter).toBe(`user_id=eq.${USER_ID}`)
    expect(mocks.subscribe).toHaveBeenCalledTimes(1)

    // Changing userId cleans up the previous subscription and re-subscribes
    const otherUserId = '99999999-9999-4999-8999-999999999999'
    rerender({ userId: otherUserId })
    expect(mocks.unsubscribe).toHaveBeenCalledTimes(1)
    expect(mocks.subscribe).toHaveBeenCalledTimes(2)

    const latestNotifListener = [...mocks.listeners]
      .reverse()
      .find((l) => l.filter.table === 'notifications')
    expect(latestNotifListener?.filter.filter).toBe(`user_id=eq.${otherUserId}`)

    unmount()
    expect(mocks.unsubscribe).toHaveBeenCalledTimes(2)
  })

  it('does NOT subscribe to notifications when userId is missing (guest browsing)', () => {
    renderHook(() => useRealtimeSubscription(true, null))

    const subscribedTables = new Set(mocks.listeners.map((l) => l.filter.table))
    expect(subscribedTables.has('notifications')).toBe(false)
    expect(subscribedTables.size).toBe(9)
  })

  it('handles notifications INSERT, UPDATE, and DELETE live in React Query cache with deduplication', () => {
    queryClient.setQueryData<Notification[]>(notificationsQueryKey(USER_ID), [
      {
        id: 'notif-surge-venue-1-123',
        type: 'venue_surge',
        userId: 'system',
        venueId: 'venue-1',
        createdAt: '2026-12-31T00:00:00.000Z',
        read: false,
      },
    ])

    renderHook(() => useRealtimeSubscription(true, USER_ID))
    const notifListener = findListener('notifications')

    // INSERT supersedes matching synthetic surge notice and avoids duplicates
    act(() => {
      notifListener.handler({
        eventType: 'INSERT',
        new: {
          id: NOTIF_ID_1,
          user_id: USER_ID,
          type: 'venue_surge',
          pulse_id: null,
          venue_id: 'venue-1',
          reaction_type: null,
          energy_threshold: null,
          recommended_venue_id: null,
          read: false,
          created_at: '2026-12-31T01:00:00.000Z',
        },
        old: {},
      })
    })

    let cached = queryClient.getQueryData<Notification[]>(notificationsQueryKey(USER_ID)) ?? []
    expect(cached).toHaveLength(1)
    expect(cached[0].id).toBe(NOTIF_ID_1)
    expect(cached[0].read).toBe(false)

    // Duplicate INSERT with same id does not duplicate
    act(() => {
      notifListener.handler({
        eventType: 'INSERT',
        new: {
          id: NOTIF_ID_1,
          user_id: USER_ID,
          type: 'venue_surge',
          pulse_id: null,
          venue_id: 'venue-1',
          reaction_type: null,
          energy_threshold: null,
          recommended_venue_id: null,
          read: false,
          created_at: '2026-12-31T01:00:00.000Z',
        },
        old: {},
      })
    })
    cached = queryClient.getQueryData<Notification[]>(notificationsQueryKey(USER_ID)) ?? []
    expect(cached).toHaveLength(1)

    // UPDATE marks row read live
    act(() => {
      notifListener.handler({
        eventType: 'UPDATE',
        new: {
          id: NOTIF_ID_1,
          user_id: USER_ID,
          type: 'venue_surge',
          pulse_id: null,
          venue_id: 'venue-1',
          reaction_type: null,
          energy_threshold: null,
          recommended_venue_id: null,
          read: true,
          created_at: '2026-12-31T01:00:00.000Z',
        },
        old: { id: NOTIF_ID_1 },
      })
    })
    cached = queryClient.getQueryData<Notification[]>(notificationsQueryKey(USER_ID)) ?? []
    expect(cached[0].read).toBe(true)

    // INSERT second notification then DELETE first
    act(() => {
      notifListener.handler({
        eventType: 'INSERT',
        new: {
          id: NOTIF_ID_2,
          user_id: USER_ID,
          type: 'friend_pulse',
          pulse_id: 'pulse-1',
          venue_id: 'venue-1',
          reaction_type: null,
          energy_threshold: null,
          recommended_venue_id: null,
          read: false,
          created_at: '2026-12-31T02:00:00.000Z',
        },
        old: {},
      })
      notifListener.handler({
        eventType: 'DELETE',
        new: {},
        old: { id: NOTIF_ID_1 },
      })
    })
    cached = queryClient.getQueryData<Notification[]>(notificationsQueryKey(USER_ID)) ?? []
    expect(cached.map((n) => n.id)).toEqual([NOTIF_ID_2])
  })

  it('batches reactions and pulse_reactions through reactionBatcher and merges deltas into cached pulses', () => {
    const initialPulse: Pulse = {
      id: 'pulse-1',
      userId: 'author-1',
      venueId: 'venue-1',
      photos: [],
      energyRating: 'buzzing',
      createdAt: '2026-12-31T00:00:00.000Z',
      expiresAt: '2026-12-31T06:00:00.000Z',
      reactions: { fire: ['user-a'], eyes: [], skull: [], lightning: [] },
      views: 1,
    }
    queryClient.setQueryData<Pulse[]>(['pulses'], [initialPulse])

    renderHook(() => useRealtimeSubscription(true, USER_ID))

    const reactionsListener = findListener('reactions')
    const pulseReactionsListener = findListener('pulse_reactions')

    act(() => {
      reactionsListener.handler({
        eventType: 'INSERT',
        new: { pulse_id: 'pulse-1', user_id: 'user-b', reaction_type: 'fire', deleted_at: null },
        old: {},
      })
      pulseReactionsListener.handler({
        eventType: 'INSERT',
        new: { pulse_id: 'pulse-1', user_id: 'user-c', reaction_type: 'lightning' },
        old: {},
      })
      // Soft-delete removes user-a's fire reaction
      reactionsListener.handler({
        eventType: 'UPDATE',
        new: {
          pulse_id: 'pulse-1',
          user_id: 'user-a',
          reaction_type: 'fire',
          deleted_at: '2026-12-31T01:00:00.000Z',
        },
        old: {},
      })
    })

    // Still buffered until batcher flushes
    expect(reactionBatcher.pending).toBe(3)

    act(() => {
      reactionBatcher.flush()
    })

    const updated = queryClient.getQueryData<Pulse[]>(['pulses']) ?? []
    expect(updated[0].reactions.fire).toEqual(['user-b'])
    expect(updated[0].reactions.lightning).toEqual(['user-c'])
  })

  it('batches check_ins and presence through presenceBatcher and updates query caches', () => {
    const venue: Venue = {
      id: 'venue-1',
      name: 'Test Lounge',
      location: { lat: 47.6, lng: -122.3, address: '123 Main' },
      pulseScore: 50,
      verifiedCheckInCount: 2,
    }
    queryClient.setQueryData([...CITY_CATALOG_QUERY_KEY, 'seattle'], {
      key: 'seattle',
      venues: [venue],
      usedFallback: false,
    })

    renderHook(() => useRealtimeSubscription(true, USER_ID))

    const checkInsListener = findListener('check_ins')
    const presenceListener = findListener('presence')

    act(() => {
      checkInsListener.handler({
        eventType: 'INSERT',
        new: {
          id: 'ci-1',
          venue_id: 'venue-1',
          user_id: 'user-2',
          created_at: '2026-12-31T03:00:00.000Z',
          deleted_at: null,
        },
        old: {},
      })
      presenceListener.handler({
        eventType: 'INSERT',
        new: {
          id: 'pres-1',
          venue_id: 'venue-1',
          user_id: 'user-2',
          checked_in_at: '2026-12-31T03:00:00.000Z',
          left_at: null,
          visibility: 'everyone',
        },
        old: {},
      })
    })

    expect(presenceBatcher.pending).toBe(2)

    act(() => {
      presenceBatcher.flush()
    })

    const presenceCache = queryClient.getQueryData<Record<string, unknown>>(['venue-presence'])
    expect(presenceCache).toBeDefined()
    expect(presenceCache?.['check-in:ci-1']).toBeDefined()
    expect(presenceCache?.['presence:venue-1:user-2']).toBeDefined()

    const catalog = queryClient.getQueryData<{ venues: Venue[] }>([...CITY_CATALOG_QUERY_KEY, 'seattle'])
    expect(catalog?.venues[0].verifiedCheckInCount).toBe(3)
    expect(catalog?.venues[0].lastActivity).toBe('2026-12-31T03:00:00.000Z')
  })

  it('invokes onFollowChange when a follows event matches the signed-in user', () => {
    const onFollowChange = vi.fn<(change: FollowRealtimeChange) => void>()
    renderHook(() => useRealtimeSubscription(true, USER_ID, { onFollowChange }))

    const followsListener = findListener('follows')

    act(() => {
      followsListener.handler({
        eventType: 'INSERT',
        new: {
          id: 'f-1',
          follower_id: USER_ID,
          target_kind: 'user',
          target_user_id: 'friend-1',
          target_venue_id: null,
          deleted_at: null,
        },
        old: {},
      })
      followsListener.handler({
        eventType: 'UPDATE',
        new: {
          id: 'f-2',
          follower_id: USER_ID,
          target_kind: 'venue',
          target_user_id: null,
          target_venue_id: 'venue-9',
          deleted_at: '2026-12-31T04:00:00.000Z',
        },
        old: {},
      })
    })

    expect(onFollowChange).toHaveBeenCalledTimes(2)
    expect(onFollowChange).toHaveBeenNthCalledWith(1, {
      followerId: USER_ID,
      targetKind: 'user',
      targetId: 'friend-1',
      removed: false,
    })
    expect(onFollowChange).toHaveBeenNthCalledWith(2, {
      followerId: USER_ID,
      targetKind: 'venue',
      targetId: 'venue-9',
      removed: true,
    })
  })
})
