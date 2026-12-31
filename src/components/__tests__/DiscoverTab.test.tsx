// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { DiscoverTab } from '@/components/DiscoverTab'
import type { User, Venue } from '@/lib/types'
import type { VenueEvent } from '@/lib/events'

afterEach(() => {
  cleanup()
})

const currentUser: User = {
  id: 'user-1',
  username: 'nightowl',
  friends: [],
  createdAt: new Date().toISOString(),
}

const venue: Venue = {
  id: 'venue-1',
  name: 'Neon Loft',
  location: { lat: 47.6062, lng: -122.3321, address: '123 Pike St' },
  pulseScore: 78,
  category: 'Nightclub',
}

const soonEvent: VenueEvent = {
  id: 'event-1',
  venueId: venue.id,
  title: 'Late Night Vinyl Set',
  description: 'Resident DJs spinning deep house.',
  category: 'dj_set',
  startTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
  endTime: new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString(),
  rsvps: { 'other-user': 'going' },
  createdByUserId: 'owner-1',
  createdAt: new Date().toISOString(),
}

describe('DiscoverTab', () => {
  it('omits My Tickets tile, MoodSelector, and non-functional RSVP buttons, and opens /events from event previews', () => {
    const onNavigate = vi.fn()

    render(
      <DiscoverTab
        venues={[venue]}
        pulses={[]}
        pulsesWithUsers={[]}
        currentUser={currentUser}
        allUsers={[currentUser]}
        stories={[]}
        events={[soonEvent]}
        onVenueClick={vi.fn()}
        onStoryClick={vi.fn()}
        onAddFriend={vi.fn()}
        onNavigate={onNavigate}
        isFollowed={() => false}
        onToggleFollow={vi.fn()}
      />,
    )

    // No My Tickets tile
    expect(screen.queryByText(/My Tickets/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Not in this release/i)).not.toBeInTheDocument()

    // No MoodSelector row
    expect(screen.queryByText(/What's the mood/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Mood/i)).not.toBeInTheDocument()

    // Event preview is shown without no-op Going / Interested RSVP buttons
    expect(screen.getByText('Happening Soon')).toBeInTheDocument()
    expect(screen.getByText('Late Night Vinyl Set')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Going$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Interested$/i })).not.toBeInTheDocument()

    // Tapping the event preview directs to /events
    const previewButton = screen.getByRole('button', {
      name: /View Late Night Vinyl Set at Neon Loft on Events to RSVP/i,
    })
    fireEvent.click(previewButton)
    expect(onNavigate).toHaveBeenCalledWith('events')
  })
})
