// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RightNowSection } from '@/components/RightNowSection'
import { clearReports } from '@/lib/live-intelligence'
import { clearVenueOperatorStatuses, updateVenueOperatorStatus } from '@/lib/venue-operator-live'
import type { Pulse, User, Venue } from '@/lib/types'

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: Record<string, unknown>) => {
      const { whileTap: _t, whileHover: _h, ...rest } = props
      return <div {...(rest as React.HTMLAttributes<HTMLDivElement>)}>{children as React.ReactNode}</div>
    },
  },
}))

function makeUser(): User {
  return {
    id: 'user-1',
    username: 'tester',
    friends: [],
    createdAt: new Date('2026-01-01T00:00:00.000Z').toISOString(),
    favoriteVenues: [],
    followedVenues: [],
    venueCheckInHistory: {},
  }
}

function makeVenue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: 'venue-1',
    name: 'Test Room',
    location: { lat: 47.61, lng: -122.32, address: 'Seattle, WA' },
    pulseScore: 85,
    category: 'Bar',
    lastPulseAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    ...overrides,
  }
}

function makePulse(overrides: Partial<Pulse> = {}): Pulse {
  const now = Date.now()
  return {
    id: 'pulse-1',
    userId: 'reporter-1',
    venueId: 'venue-1',
    photos: [],
    energyRating: 'electric',
    locationVerified: false,
    createdAt: new Date(now - 5 * 60_000).toISOString(),
    expiresAt: new Date(now + 80 * 60_000).toISOString(),
    reactions: { fire: [], eyes: [], skull: [], lightning: [] },
    views: 0,
    ...overrides,
  }
}

describe('RightNowSection badge tone', () => {
  beforeEach(() => {
    clearReports()
    clearVenueOperatorStatuses()
  })

  it('renders muted InfoPill when a venue has "No live signal" or only unverified pulses', () => {
    const venueNoSignal = makeVenue({ id: 'v-none', name: 'Quiet Listing', pulseScore: 82 })
    const venueUnverified = makeVenue({ id: 'v-unverified', name: 'Unverified Room', pulseScore: 88 })

    render(
      <RightNowSection
        venues={[venueNoSignal, venueUnverified]}
        pulses={[makePulse({ venueId: 'v-unverified', locationVerified: false })]}
        currentUser={makeUser()}
        onVenueClick={vi.fn()}
      />,
    )

    const noSignalPill = screen.getByText('No live signal').closest('span')
    expect(noSignalPill).toHaveAttribute('data-tone', 'muted')
    expect(noSignalPill?.className).not.toContain('emerald')

    const unverifiedPill = screen.getByText('Unverified pulse').closest('span')
    expect(unverifiedPill).toHaveAttribute('data-tone', 'muted')
    expect(unverifiedPill?.className).not.toContain('emerald')
  })

  it('renders verified emerald InfoPill for owner-confirmed or GPS-verified live signals', () => {
    const venueOwner = makeVenue({ id: 'v-owner', name: 'Owner Confirmed Spot', pulseScore: 82 })
    const venueGps = makeVenue({ id: 'v-gps', name: 'GPS Verified Spot', pulseScore: 85 })

    updateVenueOperatorStatus('v-owner', 'owner-1', {
      doorNote: 'No line right now',
    })

    render(
      <RightNowSection
        venues={[venueOwner, venueGps]}
        pulses={[
          makePulse({ id: 'p-gps-1', venueId: 'v-gps', userId: 'u1', locationVerified: true }),
          makePulse({ id: 'p-gps-2', venueId: 'v-gps', userId: 'u2', locationVerified: true }),
        ]}
        currentUser={makeUser()}
        onVenueClick={vi.fn()}
      />,
    )

    const ownerPills = screen.getAllByText('Venue verified').map((el) => el.closest('span'))
    expect(ownerPills.length).toBeGreaterThan(0)
    for (const pill of ownerPills) {
      expect(pill).toHaveAttribute('data-tone', 'verified')
      expect(pill?.className).toContain('emerald')
    }

    const gpsPills = screen.getAllByText('Verified guest reports').map((el) => el.closest('span'))
    expect(gpsPills.length).toBeGreaterThan(0)
    for (const pill of gpsPills) {
      expect(pill).toHaveAttribute('data-tone', 'verified')
      expect(pill?.className).toContain('emerald')
    }
  })
})
