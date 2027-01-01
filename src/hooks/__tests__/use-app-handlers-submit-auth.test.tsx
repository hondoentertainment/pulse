// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { User, Venue } from '@/lib/types'

const authState = vi.hoisted(() => ({
  session: null as { access_token: string } | null,
  isPlaceholder: false,
}))

const setters = vi.hoisted(() => ({
  navigate: vi.fn(),
}))

const toast = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  message: vi.fn(),
}))

const venue: Venue = {
  id: 'venue-1',
  name: 'Test Bar',
  location: { lat: 47.6, lng: -122.3, address: '123 Pike St' },
  pulseScore: 50,
}

const currentUser: User = {
  id: 'guest-browse',
  username: 'guest',
  friends: [],
  createdAt: '1970-01-01T00:00:00.000Z',
}

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return {
    ...actual,
    useNavigate: () => setters.navigate,
  }
})

vi.mock('sonner', () => ({ toast }))

const trackMock = vi.hoisted(() => vi.fn())
const trackFunnelMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/observability/analytics', () => ({
  track: (...args: unknown[]) => trackMock(...args),
  trackUnregisteredEvent: vi.fn(),
}))

vi.mock('@/lib/funnel-events', () => ({
  trackFunnel: (...args: unknown[]) => trackFunnelMock(...args),
}))

vi.mock('@/lib/pulse-sync', () => ({
  uploadPulseToSupabase: vi.fn(async () => false),
  pulseRateLimitFromUnknown: () => null,
}))

vi.mock('@/hooks/use-supabase-auth', () => ({
  useSupabaseAuth: () => ({
    session: authState.session,
    isPlaceholder: authState.isPlaceholder,
    updateProfile: vi.fn(),
  }),
}))

vi.mock('@/hooks/use-app-state', () => ({
  useAppState: () => ({
    venues: [venue],
    pulses: [],
    currentUser,
    userLocation: null,
    setActiveTab: vi.fn(),
    setSelectedVenue: vi.fn(),
    setPulses: vi.fn(),
    setVenues: vi.fn(),
    setNotifications: vi.fn(),
    setHashtags: vi.fn(),
    setStories: vi.fn(),
    setEvents: vi.fn(),
    setCrewCheckIns: vi.fn(),
    setPromotions: vi.fn(),
    setContentReports: vi.fn(),
    venueForPulse: venue,
    setVenueForPulse: vi.fn(),
    setCreateDialogOpen: vi.fn(),
    notificationSettings: {},
    crewCheckIns: [],
    crews: [],
  }),
}))

import { useAppHandlers } from '@/hooks/use-app-handlers'

function wrapper({ children }: { children: ReactNode }) {
  return <MemoryRouter>{children}</MemoryRouter>
}

describe('handleSubmitPulse auth gate', () => {
  beforeEach(() => {
    authState.session = null
    authState.isPlaceholder = false
    setters.navigate.mockClear()
    toast.error.mockClear()
    trackMock.mockClear()
    trackFunnelMock.mockClear()
  })

  it('redirects guests to /auth instead of toast-only', async () => {
    const { result } = renderHook(() => useAppHandlers(), { wrapper })
    await result.current.handleSubmitPulse({
      energyRating: 'electric',
      caption: 'Floor packed',
      photos: [],
      kind: 'review',
    })
    expect(setters.navigate).toHaveBeenCalledWith('/auth')
    expect(toast.error).toHaveBeenCalled()
  })

  it('emits pulse_created once with the real pulse UUID and first_pulse_create on first pulse', async () => {
    authState.session = { access_token: 'tok-1' }
    const { result } = renderHook(() => useAppHandlers(), { wrapper })
    await result.current.handleSubmitPulse({
      energyRating: 'buzzing',
      caption: 'Packed dance floor',
      photos: [],
      kind: 'review',
    })

    const pulseCreatedCalls = trackMock.mock.calls.filter(([name]) => name === 'pulse_created')
    expect(pulseCreatedCalls).toHaveLength(1)
    const [, props] = pulseCreatedCalls[0]
    expect(props.venueId).toBe('venue-1')
    expect(props.isFirstPulse).toBe(true)
    expect(props.pulseId).not.toMatch(/^pulse-\d+$/)
    expect(props.pulseId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    )
    expect(trackFunnelMock).toHaveBeenCalledWith('first_pulse_create', {
      venueId: 'venue-1',
      guest: false,
    })
  })
})
