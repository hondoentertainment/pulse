// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { InviteRoute } from '@/components/InviteRoute'
import { PulseRoute } from '@/components/PulseRoute'
import { ShareTargetRoute, parseIncomingShareTarget } from '@/components/ShareTargetRoute'
import { PENDING_REFERRAL_STORAGE_KEY, readPendingReferral } from '@/lib/referral-attribution'
import type { PulseWithUser, Venue } from '@/lib/types'

const navigate = vi.fn()

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => navigate }
})

const authState = { session: null as { user?: { id: string } } | null, isPlaceholder: false }
vi.mock('@/hooks/use-supabase-auth', () => ({
  useSupabaseAuth: () => authState,
}))

const sampleVenue: Venue = {
  id: 'v1',
  name: 'Neumos',
  neighborhood: 'Capitol Hill',
  city: 'Seattle',
  location: { lat: 47.614, lng: -122.32, address: '925 E Pike St' },
  pulseScore: 86,
  lastPulseAt: new Date().toISOString(),
}

const samplePulseWithUser: PulseWithUser = {
  id: 'p1',
  userId: 'u2',
  venueId: 'v1',
  photos: [],
  energyRating: 'electric',
  caption: 'Main floor is packed right now',
  createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  reactions: { fire: [], eyes: [], skull: [], lightning: [] },
  views: 12,
  user: { id: 'u2', username: 'alice', friends: [], createdAt: new Date().toISOString() },
  venue: sampleVenue,
}

vi.mock('@/hooks/use-app-state', () => ({
  useAppState: () => ({
    venues: [sampleVenue],
    pulses: [samplePulseWithUser],
    currentUser: { id: 'u1', username: 'guest', friends: [], createdAt: new Date().toISOString() },
    getPulsesWithUsers: () => [samplePulseWithUser],
  }),
}))

vi.mock('@/hooks/use-app-handlers', () => ({
  useAppHandlers: () => ({
    handleReaction: vi.fn(),
    handlePulseReport: vi.fn(),
  }),
}))

describe('InviteRoute, PulseRoute, and ShareTargetRoute', () => {
  beforeEach(() => {
    navigate.mockReset()
    window.localStorage.removeItem(PENDING_REFERRAL_STORAGE_KEY)
    authState.session = null
    authState.isPlaceholder = false
  })

  it('persists referral code on /invite/:code and routes signed-out visitors to /auth with attribution', () => {
    render(
      <MemoryRouter initialEntries={['/invite/CREW88?utm_source=ig']}>
        <Routes>
          <Route path="/invite/:code" element={<InviteRoute />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByTestId('invite-code')).toHaveTextContent('CREW88')
    expect(readPendingReferral()?.code).toBe('CREW88')
    expect(readPendingReferral()?.utmSource).toBe('ig')

    fireEvent.click(screen.getByRole('button', { name: /Sign in to accept invite/i }))
    expect(navigate).toHaveBeenCalledWith(
      '/auth?next=%2F%3Ffrom%3Dinvite%26ref%3DCREW88%26utm_source%3Dig',
    )
  })

  it('renders the target pulse and parent venue energy context on /pulse/:id', () => {
    render(
      <MemoryRouter initialEntries={['/pulse/p1?ref=SHARE7']}>
        <Routes>
          <Route path="/pulse/:id" element={<PulseRoute />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('Neumos')).toBeInTheDocument()
    expect(screen.getByText(/Main floor is packed right now/)).toBeInTheDocument()
    expect(readPendingReferral()?.code).toBe('SHARE7')

    fireEvent.click(screen.getByRole('button', { name: /Open venue/i }))
    expect(navigate).toHaveBeenCalledWith('/venue/v1?from=share&ref=SHARE7')
  })

  it('parses /share target URLs and routes directly into the app', () => {
    expect(
      parseIncomingShareTarget(
        '?url=https%3A%2F%2Fpulse-chi-nine.vercel.app%2Fapi%2Fshare%2Fvenue%3FvenueId%3Dv1%26ref%3Dabc%26utm_source%3Dig',
        [sampleVenue],
      ).resolvedRoute,
    ).toBe('/venue/v1?from=share&ref=abc&utm_source=ig')

    expect(
      parseIncomingShareTarget('?title=Neumos&text=Heading+there+tonight', [sampleVenue]).resolvedRoute,
    ).toBe('/venue/v1?from=share')

    render(
      <MemoryRouter initialEntries={['/share?url=https%3A%2F%2Fpulse-chi-nine.vercel.app%2Fvenue%2Fv1%3Fref%3Dabc']}>
        <Routes>
          <Route path="/share" element={<ShareTargetRoute />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(navigate).toHaveBeenCalledWith('/venue/v1?from=share&ref=abc', { replace: true })
  })
})
