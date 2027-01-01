// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GroupedNotification, Notification, User, Venue } from '@/lib/types'

const mocks = vi.hoisted(() => ({
  markNotificationRead: vi.fn<(id: string) => Promise<void>>(),
  markAllNotificationsRead: vi.fn<() => Promise<void>>(),
  toastError: vi.fn(),
  channelHandlers: new Map<string, Array<(payload: { new?: Record<string, unknown> }) => void>>(),
  subscribedChannels: [] as string[],
  unsubscribedChannels: [] as string[],
}))

vi.mock('sonner', () => ({
  toast: {
    error: (...args: unknown[]) => mocks.toastError(...args),
    success: vi.fn(),
  },
}))

vi.mock('@github/spark/hooks', () => ({
  useKV: (_key: string, defaultValue: unknown) => [defaultValue, vi.fn()],
}))

vi.mock('@/hooks/use-supabase-auth', () => ({
  useSupabaseAuth: () => ({
    session: { user: { id: 'user-1' } },
    user: { id: 'user-1' },
    profile: null,
    isLoading: false,
    isPlaceholder: false,
    authError: null,
  }),
}))

vi.mock('@/lib/supabase', () => ({
  hasSupabaseConfig: true,
  supabase: {
    channel: (name: string) => {
      mocks.subscribedChannels.push(name)
      const chain = {
        on: (
          _type: string,
          filter: { event?: string; table?: string; filter?: string },
          cb: (payload: { new?: Record<string, unknown> }) => void,
        ) => {
          const key = `${name}:${filter.table}:${filter.event}:${filter.filter ?? ''}`
          const existing = mocks.channelHandlers.get(key) ?? []
          existing.push(cb)
          mocks.channelHandlers.set(key, existing)
          return chain
        },
        subscribe: () => chain,
        unsubscribe: () => {
          mocks.unsubscribedChannels.push(name)
        },
      }
      return chain
    },
  },
}))

vi.mock('@/lib/data/notifications', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/data/notifications')>()
  return {
    ...actual,
    markNotificationRead: (id: string) => mocks.markNotificationRead(id),
    markAllNotificationsRead: () => mocks.markAllNotificationsRead(),
  }
})

import { NotificationCard } from '@/components/NotificationCard'
import { NotificationFeed } from '@/components/NotificationFeed'
import { useRealtimeSubscription } from '@/hooks/use-realtime-subscription'
import { mergeNotificationsById, upsertNotificationById } from '@/hooks/use-app-state'

const venue: Venue = {
  id: 'neumos',
  name: 'Neumos',
  location: { lat: 47.614, lng: -122.32, address: '925 E Pike St' },
  pulseScore: 80,
}

const currentUser: User = {
  id: 'user-1',
  username: 'me',
  friends: [],
  createdAt: '2026-10-01T00:00:00.000Z',
}

beforeEach(() => {
  mocks.markNotificationRead.mockReset()
  mocks.markAllNotificationsRead.mockReset()
  mocks.toastError.mockReset()
  mocks.channelHandlers.clear()
  mocks.subscribedChannels.length = 0
  mocks.unsubscribedChannels.length = 0
})

describe('NotificationCard impact fallback', () => {
  it('renders impact notifications from night-coach without energyThreshold', () => {
    const notification: GroupedNotification = {
      id: 'impact-1',
      type: 'impact',
      userId: 'user-1',
      venueId: 'neumos',
      venue,
      read: false,
      createdAt: new Date().toISOString(),
    }

    render(<NotificationCard notification={notification} />)
    expect(screen.getByText('Neumos')).toBeInTheDocument()
    expect(screen.getByText('Tonight Digest')).toBeInTheDocument()
  })

  it('still renders threshold impact notifications when energyThreshold is present', () => {
    const notification: GroupedNotification = {
      id: 'impact-2',
      type: 'impact',
      userId: 'user-1',
      venueId: 'neumos',
      venue,
      energyThreshold: 'electric',
      read: false,
      createdAt: new Date().toISOString(),
    }

    render(<NotificationCard notification={notification} />)
    expect(screen.getByText('You Moved The Needle')).toBeInTheDocument()
    expect(screen.getByText('Electric')).toBeInTheDocument()
  })
})

describe('NotificationFeed persistence and rollback', () => {
  function Harness({ initial }: { initial: Notification[] }) {
    const [items, setItems] = useState<Notification[]>(initial)
    return (
      <NotificationFeed
        currentUser={currentUser}
        pulses={[]}
        venues={[venue]}
        notifications={items}
        onNotificationsChange={(update) => {
          setItems((curr) => (typeof update === 'function' ? update(curr) : update))
        }}
        onNotificationClick={vi.fn()}
      />
    )
  }

  it('optimistically marks a grouped notification read and persists every grouped id', async () => {
    mocks.markNotificationRead.mockResolvedValue(undefined)
    const now = new Date().toISOString()
    render(
      <Harness
        initial={[
          { id: 'n1', type: 'venue_surge', userId: 'user-1', venueId: 'neumos', read: false, createdAt: now },
          { id: 'n2', type: 'venue_surge', userId: 'user-1', venueId: 'neumos', read: false, createdAt: now },
        ]}
      />,
    )

    expect(screen.getByText('1 unread notification')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open surging venue' }))

    await waitFor(() => {
      expect(screen.queryByText('1 unread notification')).not.toBeInTheDocument()
    })
    expect(mocks.markNotificationRead).toHaveBeenCalledWith('n1')
    expect(mocks.markNotificationRead).toHaveBeenCalledWith('n2')
  })

  it('rolls back single/grouped read state and shows an error toast when persistence fails', async () => {
    mocks.markNotificationRead.mockRejectedValue(new Error('network'))
    const now = new Date().toISOString()
    render(
      <Harness
        initial={[
          { id: 'n1', type: 'venue_surge', userId: 'user-1', venueId: 'neumos', read: false, createdAt: now },
        ]}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Open surging venue' }))

    await waitFor(() => {
      expect(mocks.toastError).toHaveBeenCalledWith('Could not mark notification as read')
    })
    expect(screen.getByText('1 unread notification')).toBeInTheDocument()
  })

  it('persists mark all read and rolls back on failure', async () => {
    mocks.markAllNotificationsRead.mockRejectedValue(new Error('boom'))
    const now = new Date().toISOString()
    render(
      <Harness
        initial={[
          { id: 'n1', type: 'impact', userId: 'user-1', venueId: 'neumos', read: false, createdAt: now },
        ]}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Mark all read/i }))

    await waitFor(() => {
      expect(mocks.markAllNotificationsRead).toHaveBeenCalledOnce()
      expect(mocks.toastError).toHaveBeenCalledWith('Could not mark notifications as read')
    })
    expect(screen.getByText('1 unread notification')).toBeInTheDocument()
  })
})

describe('Notification Realtime subscription & deduplication', () => {
  it('subscribes only when authenticated and scopes channel to user_id', () => {
    const onNotificationChange = vi.fn()

    const { rerender, unmount } = renderHook(
      ({ userId }: { userId: string | null }) =>
        useRealtimeSubscription(true, { userId, onNotificationChange }),
      { initialProps: { userId: null as string | null } },
    )

    expect(mocks.subscribedChannels.some((c) => c.startsWith('notifications-realtime:'))).toBe(false)

    rerender({ userId: 'user-42' })
    expect(mocks.subscribedChannels).toContain('notifications-realtime:user-42')

    const insertKey = 'notifications-realtime:user-42:notifications:INSERT:user_id=eq.user-42'
    const updateKey = 'notifications-realtime:user-42:notifications:UPDATE:user_id=eq.user-42'
    expect(mocks.channelHandlers.get(insertKey)?.length).toBe(1)
    expect(mocks.channelHandlers.get(updateKey)?.length).toBe(1)

    mocks.channelHandlers.get(insertKey)?.[0]({
      new: {
        id: 'notif-1',
        user_id: 'user-42',
        type: 'friend_pulse',
        pulse_id: 'p-1',
        venue_id: 'neumos',
        reaction_type: null,
        energy_threshold: null,
        recommended_venue_id: null,
        read: false,
        created_at: '2026-10-01T04:00:00.000Z',
      },
    })

    expect(onNotificationChange).toHaveBeenCalledWith({
      id: 'notif-1',
      userId: 'user-42',
      type: 'friend_pulse',
      pulseId: 'p-1',
      venueId: 'neumos',
      reactionType: undefined,
      energyThreshold: undefined,
      recommendedVenueId: undefined,
      read: false,
      createdAt: '2026-10-01T04:00:00.000Z',
    })

    unmount()
    expect(mocks.unsubscribedChannels).toContain('notifications-realtime:user-42')
  })

  it('deduplicates incoming notifications by ID on insert and update', () => {
    const first: Notification = {
      id: 'n1',
      userId: 'u1',
      type: 'impact',
      venueId: 'neumos',
      read: false,
      createdAt: '2026-10-01T04:00:00.000Z',
    }
    const updated: Notification = { ...first, read: true }
    const newer: Notification = {
      id: 'n2',
      userId: 'u1',
      type: 'friend_pulse',
      venueId: 'neumos',
      read: false,
      createdAt: '2026-10-01T05:00:00.000Z',
    }

    const afterInsert = upsertNotificationById([], first)
    const afterDup = upsertNotificationById(afterInsert, updated)
    expect(afterDup).toHaveLength(1)
    expect(afterDup[0].read).toBe(true)

    const merged = mergeNotificationsById(afterDup, [newer, first])
    expect(merged.map((n) => n.id)).toEqual(['n2', 'n1'])
  })
})
