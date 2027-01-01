// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { User, Venue } from '@/lib/types'
import type { PickRow } from '@/lib/discovery'

const {
  rpcMock,
  broadcastHandlers,
  sendMock,
  unsubscribeMock,
  listMyCrewsTonightMock,
} = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  broadcastHandlers: new Map<string, () => void>(),
  sendMock: vi.fn(),
  unsubscribeMock: vi.fn(),
  listMyCrewsTonightMock: vi.fn(),
}))

vi.mock('@/lib/supabase', () => {
  const channel = {
    on: vi.fn((_type: string, filter: { event: string }, cb: () => void) => {
      broadcastHandlers.set(filter.event, cb)
      return channel
    }),
    subscribe: vi.fn(() => channel),
    send: sendMock,
    unsubscribe: unsubscribeMock,
  }
  return {
    supabase: {
      rpc: rpcMock,
      channel: vi.fn(() => channel),
    },
    hasSupabaseConfig: true,
  }
})

vi.mock('@/hooks/use-supabase-auth', () => ({
  useSupabaseAuth: () => ({
    session: { user: { id: 'viewer-1' } },
    isPlaceholder: false,
  }),
}))

vi.mock('@/lib/data', () => ({
  USE_SUPABASE_BACKEND: true,
  CrewTonightData: {
    listMyCrewsTonight: listMyCrewsTonightMock,
  },
}))

import { NightBallot } from '@/components/NightBallot'
import { CrewPage } from '@/components/CrewPage'
import { CrewTonightPicker } from '@/components/CrewTonightPicker'

function withProviders(children: ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return (
    <MemoryRouter>
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    </MemoryRouter>
  )
}

const sampleVenue: Venue = {
  id: 'venue-1',
  name: 'Neumos',
  location: { lat: 47.614, lng: -122.319, address: '925 E Pike St' },
  city: 'Seattle',
  state: 'WA',
  category: 'Music Venue',
  pulseScore: 82,
  scoreVelocity: 12,
  lastActivity: new Date().toISOString(),
  preTrending: false,
}

const sampleUser: User = {
  id: 'viewer-1',
  username: 'alex',
  friends: ['friend-1', 'friend-2'],
  favoriteVenues: [],
  followedVenues: [],
  createdAt: new Date().toISOString(),
}

describe('NightBallot live broadcast sync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    broadcastHandlers.clear()
  })

  it('refetches on broadcast vote events and broadcasts anonymous signal after voting', async () => {
    const closes = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    let voteCount = 1
    rpcMock.mockImplementation(async (_fn: string, params: { venue_choice?: string }) => {
      if (params.venue_choice) {
        voteCount += 1
      }
      return {
        data: [{ venue_id: 'venue-1', votes: voteCount, mine: Boolean(params.venue_choice), closes }],
        error: null,
      }
    })

    const rows = [{ v: sampleVenue }] as unknown as PickRow[]
    render(withProviders(<NightBallot id="poll-123" rows={rows} user="viewer-1" />))

    const button = await screen.findByRole('button', { name: /Neumos · 1 vote/i })
    expect(broadcastHandlers.has('vote')).toBe(true)

    // Cast a vote -> broadcasts anonymous poll update without voter identity
    fireEvent.click(button)
    await waitFor(() => {
      expect(sendMock).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'broadcast',
          event: 'vote',
          payload: expect.objectContaining({ pollId: 'poll-123' }),
        }),
      )
    })
    const sentPayload = sendMock.mock.calls[0][0].payload as Record<string, unknown>
    expect(sentPayload).not.toHaveProperty('userId')
    expect(sentPayload).not.toHaveProperty('voter')
    expect(sentPayload).not.toHaveProperty('choice')

    // Simulate another device broadcasting a vote event -> triggers RPC refetch
    voteCount = 3
    broadcastHandlers.get('vote')?.()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Neumos · 3 votes/i })).toBeTruthy()
    })
  })
})

describe('CrewTonightPicker unlock and real usernames', () => {
  it('stays locked until pinned and displays real usernames once unlocked', () => {
    const onSave = vi.fn()
    const onInvite = vi.fn()
    const people = [
      { id: '11111111-aaaa-bbbb-cccc-000000000001', username: 'maya_sea' },
      { id: '22222222-aaaa-bbbb-cccc-000000000002', username: 'sam_pdx' },
    ]

    const { rerender } = render(
      <CrewTonightPicker
        followedPeople={people}
        ownerId="viewer-1"
        pinned={false}
        onSave={onSave}
        onInvite={onInvite}
      />,
    )
    expect(screen.getByText(/Pin this room to My night first/i)).toBeTruthy()

    rerender(
      <CrewTonightPicker
        followedPeople={people}
        ownerId="viewer-1"
        pinned
        onSave={onSave}
        onInvite={onInvite}
      />,
    )
    expect(screen.getByRole('button', { name: 'maya_sea' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'sam_pdx' })).toBeTruthy()
    expect(screen.queryByText('11111111')).toBeNull()
  })
})

describe('Server-backed CrewPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders persisted tonight crews with venue link, headings, and arrivals', async () => {
    const nowIso = new Date().toISOString()
    listMyCrewsTonightMock.mockResolvedValue([
      {
        id: 'crew-1',
        ownerId: 'viewer-1',
        venueId: 'venue-1',
        nightDate: '2026-10-01',
        createdAt: nowIso,
        members: [
          { id: 'viewer-1', username: 'alex', isOwner: true, status: 'crew' },
          { id: 'friend-1', username: 'maya_sea', isOwner: false, status: 'here', checkedInAt: nowIso },
          { id: 'friend-2', username: 'sam_pdx', isOwner: false, status: 'heading', headingSince: nowIso },
        ],
        activeHeadings: [
          { userId: 'friend-2', displayName: 'sam_pdx', createdAt: nowIso },
        ],
        hereNow: [
          { userId: 'friend-1', venueId: 'venue-1', checkedInAt: nowIso, username: 'maya_sea' },
        ],
      },
    ])

    const onVenueClick = vi.fn()
    render(
      withProviders(
        <CrewPage
          currentUser={sampleUser}
          venues={[sampleVenue]}
          onBack={vi.fn()}
          onVenueClick={onVenueClick}
        />,
      ),
    )

    expect(await screen.findByText('Neumos')).toBeTruthy()
    expect(screen.getByTestId('crew-card-arrival').textContent).toContain('maya_sea is here')
    expect(screen.getByTestId('crew-card-headings').textContent).toContain('sam_pdx heading there')

    fireEvent.click(screen.getByRole('button', { name: 'Open room' }))
    expect(onVenueClick).toHaveBeenCalledWith('venue-1')
  })
})
