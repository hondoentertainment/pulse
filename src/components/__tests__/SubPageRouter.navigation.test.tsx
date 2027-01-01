// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { SubPageRouter } from '@/components/SubPageRouter'
import type { User, Venue } from '@/lib/types'

const mockAuthState = {
  session: null as { user: { id: string; app_metadata?: Record<string, unknown>; role?: string } } | null,
  isPlaceholder: false,
  isLoading: false,
  updateProfile: vi.fn(),
}

vi.mock('@/hooks/use-supabase-auth', () => ({
  useSupabaseAuth: () => mockAuthState,
}))

vi.mock('@/components/CrewPage', () => ({
  CrewPage: ({ onBack }: { onBack: () => void }) => (
    <div>
      <h1>CrewPage</h1>
      <button type="button" onClick={onBack}>Back</button>
    </div>
  ),
}))

vi.mock('@/components/EventsPage', () => ({
  EventsPage: ({ onBack }: { onBack: () => void }) => (
    <div>
      <h1>EventsPage</h1>
      <button type="button" onClick={onBack}>Back</button>
    </div>
  ),
}))

vi.mock('@/components/NightPlannerPage', () => ({
  NightPlannerPage: ({ onBack }: { onBack: () => void }) => (
    <div>
      <h1>NightPlannerPage</h1>
      <button type="button" onClick={onBack}>Back</button>
    </div>
  ),
}))

vi.mock('@/components/PlaylistsPage', () => ({
  PlaylistsPage: ({ onBack }: { onBack: () => void }) => (
    <div>
      <h1>PlaylistsPage</h1>
      <button type="button" onClick={onBack}>Back</button>
    </div>
  ),
}))

vi.mock('@/components/InsightsPage', () => ({
  InsightsPage: ({ onBack }: { onBack: () => void }) => (
    <div>
      <h1>InsightsPage</h1>
      <button type="button" onClick={onBack}>Back</button>
    </div>
  ),
}))

vi.mock('@/components/ModerationQueuePage', () => ({
  ModerationQueuePage: ({ onBack }: { onBack: () => void }) => (
    <div>
      <h1>ModerationQueueInternal</h1>
      <button type="button">Triage Mode On</button>
      <button type="button" onClick={onBack}>Back</button>
    </div>
  ),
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

const mockAppState = {
  subPage: null as string | null,
  setSubPage: vi.fn(),
  currentUser: mockUser,
  moderatedPulses: [],
  venues: [mockVenue],
  visibleVenues: [mockVenue],
  crews: [],
  crewCheckIns: [],
  events: [],
  playlists: [],
  pulses: [],
  pulsesWithUsers: [],
  contentReports: [],
  userLocation: null,
  followedVenues: [],
  integrationVenue: null as Venue | null,
  setIntegrationVenue: vi.fn(),
  integrationsEnabled: true,
  setSelectedVenue: vi.fn(),
  setSimulatedLocation: vi.fn(),
  setCrews: vi.fn(),
  setCrewCheckIns: vi.fn(),
  setPlaylists: vi.fn(),
  setContentReports: vi.fn(),
}

vi.mock('@/hooks/use-app-state', () => ({
  useAppState: () => mockAppState,
}))

vi.mock('@/hooks/use-app-handlers', () => ({
  useAppHandlers: () => ({
    handleEventsUpdate: vi.fn(),
  }),
}))

function LocationDisplay() {
  const location = useLocation()
  return <div data-testid="pathname">{location.pathname}</div>
}

function renderRouter(initialEntries: string[]) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <LocationDisplay />
      <Routes>
        <Route
          path="/notifications"
          element={
            <div>
              <Link to="/crews">Open Crews</Link>
              <Link to="/events">Open Events</Link>
            </div>
          }
        />
        <Route
          path="/discover"
          element={
            <div>
              <Link to="/night-planner">Open Night Planner</Link>
              <Link to="/playlists">Open Playlists</Link>
              <Link to="/insights">Open Insights</Link>
            </div>
          }
        />
        <Route path="/crews" element={<SubPageRouter />} />
        <Route path="/events" element={<SubPageRouter />} />
        <Route path="/night-planner" element={<SubPageRouter />} />
        <Route path="/playlists" element={<SubPageRouter />} />
        <Route path="/insights" element={<SubPageRouter />} />
        <Route path="/moderation" element={<SubPageRouter />} />
        <Route path="/integrations" element={<SubPageRouter />} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  mockAuthState.session = null
  mockAuthState.isLoading = false
  mockAppState.subPage = null
  mockAppState.integrationVenue = null
  mockAppState.integrationsEnabled = true
})

afterEach(() => {
  cleanup()
})

describe('SubPageRouter history-aware back navigation and guards', () => {
  it('returns to /notifications when opening /crews or /events from FriendsTab and clicking Back', async () => {
    renderRouter(['/notifications'])

    fireEvent.click(screen.getByText('Open Crews'))
    expect(await screen.findByText('CrewPage')).toBeInTheDocument()
    expect(screen.getByTestId('pathname')).toHaveTextContent('/crews')

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByTestId('pathname')).toHaveTextContent('/notifications')

    fireEvent.click(screen.getByText('Open Events'))
    expect(await screen.findByText('EventsPage')).toBeInTheDocument()
    expect(screen.getByTestId('pathname')).toHaveTextContent('/events')

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByTestId('pathname')).toHaveTextContent('/notifications')
  })

  it('returns to /discover when opening /night-planner, /playlists, or /insights from DiscoverTab and clicking Back', async () => {
    renderRouter(['/discover'])

    for (const [linkText, heading] of [
      ['Open Night Planner', 'NightPlannerPage'],
      ['Open Playlists', 'PlaylistsPage'],
      ['Open Insights', 'InsightsPage'],
    ] as const) {
      fireEvent.click(screen.getByText(linkText))
      expect(await screen.findByText(heading)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Back' }))
      expect(screen.getByTestId('pathname')).toHaveTextContent('/discover')
    }
  })

  it('falls back to /discover on direct load of a sub-page when no in-app history exists', async () => {
    renderRouter(['/crews'])

    expect(await screen.findByText('CrewPage')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByTestId('pathname')).toHaveTextContent('/discover')
  })

  it('blocks non-moderators on /moderation with an access notice instead of triage controls', () => {
    mockAuthState.session = {
      user: { id: 'user-1', app_metadata: { role: 'user' }, role: 'authenticated' },
    }
    renderRouter(['/moderation'])

    expect(screen.getByText('Moderator access required')).toBeInTheDocument()
    expect(screen.queryByText('Triage Mode On')).not.toBeInTheDocument()
    expect(screen.queryByText('ModerationQueueInternal')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Back to Discover' }))
    expect(screen.getByTestId('pathname')).toHaveTextContent('/discover')
  })

  it('allows authorized moderators onto /moderation', async () => {
    mockAuthState.session = {
      user: { id: 'mod-1', app_metadata: { role: 'admin' }, role: 'authenticated' },
    }
    renderRouter(['/moderation'])

    expect(await screen.findByText('ModerationQueueInternal')).toBeInTheDocument()
    expect(screen.getByText('Triage Mode On')).toBeInTheDocument()
  })

  it('renders a visible fallback card with working navigation on direct /integrations visits without venue context', () => {
    mockAppState.integrationVenue = null
    renderRouter(['/integrations'])

    expect(screen.getByText('Select a venue first')).toBeInTheDocument()
    expect(screen.getByText(/require an active venue selection/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Explore Venues' }))
    expect(screen.getByTestId('pathname')).toHaveTextContent('/discover')
  })
})
