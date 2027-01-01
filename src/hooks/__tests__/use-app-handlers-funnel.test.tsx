// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { User, Venue } from '@/lib/types'
import {
  setAnalyticsAdapter,
  type TrackedEvent,
} from '@/lib/observability/analytics'
import { resetFunnelSessionForTests } from '@/lib/funnel-events'

const { toastSuccessMock, trackEventMock } = vi.hoisted(() => ({
  toastSuccessMock: vi.fn(),
  trackEventMock: vi.fn(),
}))

const venue: Venue = {
  id: 'venue-1',
  name: 'Test Bar',
  location: { lat: 47.6, lng: -122.3, address: '123 Pike St' },
  pulseScore: 50,
}

const currentUser: User = {
  id: 'user-1',
  username: 'nightowl',
  friends: [],
  createdAt: '2026-01-01T00:00:00.000Z',
}

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: toastSuccessMock,
    warning: vi.fn(),
    message: vi.fn(),
  },
}))

vi.mock('@/lib/analytics', () => ({
  trackEvent: trackEventMock,
}))

vi.mock('@/lib/supabase-api', () => ({
  togglePulseReactionInSupabase: vi.fn(),
  uploadPulseToSupabase: vi.fn().mockResolvedValue(false),
}))

vi.mock('@/hooks/use-supabase-auth', () => ({
  useSupabaseAuth: () => ({
    session: { access_token: 'tok-1' },
    isPlaceholder: false,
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
    setUserBlocks: vi.fn(),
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

describe('handleSubmitPulse funnel telemetry', () => {
  const captured: TrackedEvent[] = []

  beforeEach(() => {
    captured.length = 0
    toastSuccessMock.mockReset()
    trackEventMock.mockReset()
    resetFunnelSessionForTests()
    setAnalyticsAdapter({
      name: 'test',
      track(event) {
        captured.push(event)
      },
    })
  })

  it('emits one pulse_created with real id/kind, one first_pulse_create, no legacy pulse_submit, and share_completed on Copy link', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const { result } = renderHook(() => useAppHandlers(), { wrapper })
    await result.current.handleSubmitPulse({
      energyRating: 'buzzing',
      caption: 'Packed dance floor right now',
      photos: [],
      kind: 'review',
    })

    const pulseCreated = captured.filter((e) => e.name === 'pulse_created')
    expect(pulseCreated).toHaveLength(1)
    expect(pulseCreated[0].props).toEqual(
      expect.objectContaining({
        pulseId: expect.any(String),
        venueId: 'venue-1',
        kind: 'review',
        isFirstPulse: true,
        hasCaption: true,
      }),
    )
    expect(String((pulseCreated[0].props as { pulseId: string }).pulseId)).not.toMatch(/^pulse-/)

    const firstPulse = captured.filter((e) => e.name === 'first_pulse_create')
    expect(firstPulse).toHaveLength(1)
    expect(firstPulse[0].props).toEqual(
      expect.objectContaining({
        venueId: 'venue-1',
        guest: false,
        sessionId: expect.any(String),
      }),
    )

    expect(trackEventMock).not.toHaveBeenCalled()

    const postedToastCall = toastSuccessMock.mock.calls.find(
      (call) => call[0] === 'Live review posted!',
    )
    expect(postedToastCall).toBeTruthy()
    const copyAction = postedToastCall?.[1]?.action as { onClick: () => void } | undefined
    expect(copyAction?.onClick).toBeTypeOf('function')
    copyAction?.onClick()

    await vi.waitFor(() => {
      const shareEvents = captured.filter((e) => e.name === 'share_completed')
      expect(shareEvents).toHaveLength(1)
      expect(shareEvents[0].props).toEqual(
        expect.objectContaining({
          method: 'clipboard',
          contentType: 'venue',
          venueId: 'venue-1',
          sessionId: expect.any(String),
        }),
      )
    })
  })
})
