// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi, afterEach, beforeAll, beforeEach } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { MainTabRouter } from '@/components/MainTabRouter'
import type { User, Venue } from '@/lib/types'

const mockAuthState = {
  session: null as { user: { id: string; app_metadata?: Record<string, unknown>; role?: string } } | null,
  isPlaceholder: false,
  isLoading: false,
}

const mockListMyVenueClaims = vi.fn()
const mockHasSupabaseConfig = { value: true }

vi.mock('@/hooks/use-supabase-auth', () => ({
  useSupabaseAuth: () => mockAuthState,
}))

vi.mock('@/lib/supabase', () => ({
  get hasSupabaseConfig() {
    return mockHasSupabaseConfig.value
  },
  isE2EAuthBypassEnabled: false,
}))

vi.mock('@/lib/data/venue-claims', () => ({
  listMyVenueClaims: (...args: unknown[]) => mockListMyVenueClaims(...args),
}))

vi.mock('@/lib/pulse-hide-client', () => ({
  loadOwnHiddenPulses: vi.fn().mockResolvedValue([]),
}))

const mockUser: User = {
  id: 'user-1',
  username: 'nightowl',
  friends: [],
  createdAt: new Date().toISOString(),
}

const mockVenue: Venue = {
  id: 'venue-1',
  name: 'Neon Loft',
  location: { lat: 47.6062, lng: -122.3321, address: '123 Pike St' },
  pulseScore: 70,
}

vi.mock('@/hooks/use-app-state', () => ({
  useAppState: () => ({
    selectedMarketKey: 'seattle',
    venues: [mockVenue],
    visibleVenues: [mockVenue],
    moderatedPulses: [],
    currentUser: mockUser,
    stories: [],
    events: [],
    favoriteVenues: [],
    followedVenues: [],
    userLocation: null,
    unitSystem: 'imperial',
    setSelectedVenue: vi.fn(),
    socialDashboardEnabled: false,
    setShowAdminDashboard: vi.fn(),
    setStoryViewerOpen: vi.fn(),
    setStoryViewerStories: vi.fn(),
    isFollowed: () => false,
    pulsesWithUsers: [],
    notifications: [],
    setNotifications: vi.fn(),
  }),
}))

vi.mock('@/hooks/use-app-handlers', () => ({
  useAppHandlers: () => ({
    handleReaction: vi.fn(),
    handleToggleFollow: vi.fn(),
    handleNotificationClick: vi.fn(),
    handleAddFriend: vi.fn(),
    handleToggleFriendFollow: vi.fn(),
    handleCreatePulse: vi.fn(),
  }),
}))

beforeAll(async () => {
  await import('@/components/ProfileTab')
}, 15_000)

beforeEach(() => {
  mockAuthState.session = null
  mockAuthState.isPlaceholder = false
  mockAuthState.isLoading = false
  mockHasSupabaseConfig.value = true
  mockListMyVenueClaims.mockReset()
  mockListMyVenueClaims.mockResolvedValue([])
})

afterEach(() => {
  cleanup()
})

function renderProfileRoute() {
  return render(
    <MemoryRouter initialEntries={['/profile']}>
      <MainTabRouter />
    </MemoryRouter>,
  )
}

describe('MainTabRouter operator gating on ProfileTab', () => {
  it('hides Venue Owner Dashboard and Moderation Queue for signed-out guests while showing App Settings', async () => {
    mockAuthState.session = null
    renderProfileRoute()

    expect(await screen.findByText('App Settings', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.queryByText('Venue Owner Dashboard')).not.toBeInTheDocument()
    expect(screen.queryByText('Moderation Queue')).not.toBeInTheDocument()
  })

  it('hides Venue Owner Dashboard and Moderation Queue for standard consumers without verified claims', async () => {
    mockAuthState.session = {
      user: { id: 'user-1', app_metadata: { role: 'user' }, role: 'authenticated' },
    }
    mockListMyVenueClaims.mockResolvedValue([
      { id: 'c-1', venueId: 'venue-1', status: 'pending' },
    ])

    renderProfileRoute()

    expect(await screen.findByText('App Settings', {}, { timeout: 5000 })).toBeInTheDocument()
    await waitFor(() => {
      expect(mockListMyVenueClaims).toHaveBeenCalledWith('user-1')
    })
    expect(screen.queryByText('Venue Owner Dashboard')).not.toBeInTheDocument()
    expect(screen.queryByText('Moderation Queue')).not.toBeInTheDocument()
  })

  it('shows Venue Owner Dashboard for users with a verified venue claim', async () => {
    mockAuthState.session = {
      user: { id: 'owner-1', app_metadata: {}, role: 'authenticated' },
    }
    mockListMyVenueClaims.mockResolvedValue([
      { id: 'c-1', venueId: 'venue-1', status: 'verified' },
    ])

    renderProfileRoute()

    expect(await screen.findByText('Venue Owner Dashboard', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.getByText('App Settings')).toBeInTheDocument()
    expect(screen.queryByText('Moderation Queue')).not.toBeInTheDocument()
  })

  it('shows Moderation Queue for authorized moderators', async () => {
    mockAuthState.session = {
      user: { id: 'mod-1', app_metadata: { role: 'admin' }, role: 'authenticated' },
    }
    mockListMyVenueClaims.mockResolvedValue([])

    renderProfileRoute()

    expect(await screen.findByText('Moderation Queue', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.getByText('App Settings')).toBeInTheDocument()
    expect(screen.queryByText('Venue Owner Dashboard')).not.toBeInTheDocument()
  })
})
