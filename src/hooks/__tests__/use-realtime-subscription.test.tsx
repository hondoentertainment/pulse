// @vitest-environment jsdom

import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type PostgresHandler = (payload: { new?: Record<string, unknown>; old?: Record<string, unknown> }) => void

const { handlers, unsubscribeMock, invalidateQueriesMock } = vi.hoisted(() => ({
  handlers: new Map<string, PostgresHandler>(),
  unsubscribeMock: vi.fn(),
  invalidateQueriesMock: vi.fn(),
}))

vi.mock('@/lib/supabase', () => {
  const channel = {
    on: vi.fn((_type: string, filter: { table: string; event: string }, cb: PostgresHandler) => {
      handlers.set(`${filter.table}:${filter.event}`, cb)
      return channel
    }),
    subscribe: vi.fn(() => channel),
    unsubscribe: unsubscribeMock,
  }
  return {
    supabase: {
      channel: vi.fn(() => channel),
    },
  }
})

vi.mock('@/lib/query-client', () => ({
  queryClient: {
    getQueryData: vi.fn(() => []),
    setQueryData: vi.fn(),
    invalidateQueries: invalidateQueriesMock,
  },
}))

vi.mock('@/lib/analytics', () => ({
  trackPerformance: vi.fn(),
}))

import { useRealtimeSubscription } from '@/hooks/use-realtime-subscription'

function Harness({ enabled = true }: { enabled?: boolean }) {
  useRealtimeSubscription(enabled)
  return null
}

describe('useRealtimeSubscription crew coordination tables', () => {
  beforeEach(() => {
    handlers.clear()
    vi.clearAllMocks()
  })

  it('subscribes to crew_tonight, venue_headings, and presence and invalidates query caches', () => {
    const { unmount } = render(<Harness enabled />)

    expect(handlers.has('crew_tonight:*')).toBe(true)
    expect(handlers.has('venue_headings:*')).toBe(true)
    expect(handlers.has('presence:*')).toBe(true)

    handlers.get('crew_tonight:*')?.({ new: { venue_id: 'venue-42' } })
    expect(invalidateQueriesMock).toHaveBeenCalledWith({ queryKey: ['crew-tonight'] })
    expect(invalidateQueriesMock).toHaveBeenCalledWith({ queryKey: ['crew-im-here', 'venue-42'] })

    invalidateQueriesMock.mockClear()
    handlers.get('venue_headings:*')?.({ new: { venue_id: 'venue-42' } })
    expect(invalidateQueriesMock).toHaveBeenCalledWith({ queryKey: ['crew-tonight'] })
    expect(invalidateQueriesMock).toHaveBeenCalledWith({ queryKey: ['venue-headings', 'venue-42'] })

    invalidateQueriesMock.mockClear()
    handlers.get('presence:*')?.({ new: { venue_id: 'venue-42' } })
    expect(invalidateQueriesMock).toHaveBeenCalledWith({ queryKey: ['crew-tonight'] })
    expect(invalidateQueriesMock).toHaveBeenCalledWith({ queryKey: ['crew-im-here', 'venue-42'] })
    expect(invalidateQueriesMock).toHaveBeenCalledWith({ queryKey: ['here-now', 'venue-42'] })

    unmount()
    expect(unsubscribeMock).toHaveBeenCalledOnce()
  })
})
