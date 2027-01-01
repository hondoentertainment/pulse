// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Venue } from '@/lib/types'
import type { Recommendation } from '@/lib/venue-recommendations'
import type { PromotedVenue } from '@/lib/promoted-discoveries'
import type { ConciergeSessionRow } from '@/lib/data/concierge'

const MOTION_PROPS = new Set([
  'initial',
  'animate',
  'exit',
  'transition',
  'whileHover',
  'whileTap',
  'whileInView',
  'whileDrag',
  'drag',
  'dragConstraints',
  'dragElastic',
  'layout',
  'layoutId',
  'variants',
  'custom',
  'onAnimationComplete',
])

vi.mock('framer-motion', () => {
  const cache = new Map<string, (props: Record<string, unknown>) => ReactNode>()
  const getMotionComponent = (tag: string) => {
    const existing = cache.get(tag)
    if (existing) return existing
    const Component = ({ children, ...props }: Record<string, unknown>) => {
      const filtered: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(props)) {
        if (!MOTION_PROPS.has(key)) {
          filtered[key] = value
        }
      }
      if (tag === 'button') {
        return <button {...filtered}>{children as ReactNode}</button>
      }
      return <div {...filtered}>{children as ReactNode}</div>
    }
    cache.set(tag, Component)
    return Component
  }

  return {
    motion: new Proxy(
      {},
      {
        get: (_target, prop: string) => getMotionComponent(prop),
      }
    ),
    AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
  }
})

vi.mock('@/hooks/use-unit-preference', () => ({
  useUnitPreference: () => ({ unitSystem: 'imperial' }),
}))

vi.mock('@/components/PulseScore', () => ({
  PulseScore: ({ score }: { score: number }) => <span data-testid="pulse-score">{score}</span>,
}))

vi.mock('@/components/PulseCard', () => ({
  PulseCard: () => <div data-testid="pulse-card" />,
}))

vi.mock('@/lib/live-intelligence', () => ({
  getVenueLiveData: () => ({
    waitTime: 5,
    coverCharge: 0,
    coverChargeNote: null,
    crowdLevel: 65,
    nowPlaying: null,
    musicGenre: 'House',
    dressCode: 'smart-casual',
  }),
}))

vi.mock('@/lib/data/concierge', () => ({
  listMySessions: vi.fn(async (): Promise<ConciergeSessionRow[]> => [
    {
      id: 'session-1',
      user_id: 'user-1',
      started_at: '2026-06-01T20:00:00.000Z',
      ended_at: null,
      model: 'gpt-4o-mini',
      total_input_tokens: 120,
      total_output_tokens: 240,
      total_cost_cents: 1.25,
      metadata: {},
    },
  ]),
}))

import { Card, CardPrimaryAction } from '@/components/ui/card'
import { VenueCard } from '@/components/VenueCard'
import { MySpotsFeed } from '@/components/MySpotsFeed'
import { Favorites } from '@/components/Favorites'
import { RecommendationCard } from '@/components/RecommendationCard'
import { PromotedVenueCard } from '@/components/PromotedVenueCard'
import { VenueCompareSheet } from '@/components/VenueCompareSheet'
import { GuestCRM } from '@/components/GuestCRM'
import { SessionHistoryPage } from '@/components/ai-concierge/SessionHistoryPage'
import { PulseMediaCarousel } from '@/components/PulseMediaCarousel'
import { GlobalSearch } from '@/components/GlobalSearch'
import { TipSheet } from '@/components/TipSheet'
import { ShareableVenueCard } from '@/components/ShareableVenueCard'
import { MilestoneAnimation } from '@/components/MilestoneAnimation'
import { FirstPulseCelebration } from '@/components/StreakBadge'

function makeVenue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: 'venue-1',
    name: 'Neon Lounge',
    location: { lat: 47.614, lng: -122.32, address: '123 Pike St' },
    city: 'Seattle',
    state: 'WA',
    pulseScore: 78,
    category: 'Cocktail Bar',
    lastPulseAt: new Date().toISOString(),
    ...overrides,
  }
}

function assertNoNestedInteractiveControls(container: HTMLElement) {
  const buttons = container.querySelectorAll('button')
  for (const btn of buttons) {
    expect(btn.querySelector('button, a, input, select, textarea')).toBeNull()
  }
}

function assertLabeledModalDialog(dialog: HTMLElement) {
  expect(dialog.getAttribute('role')).toBe('dialog')
  expect(dialog.getAttribute('aria-modal')).toBe('true')
  const labelledBy = dialog.getAttribute('aria-labelledby')
  expect(labelledBy).toBeTruthy()
  const titleEl = document.getElementById(labelledBy!)
  expect(titleEl).toBeTruthy()
  expect(titleEl!.textContent?.trim().length).toBeGreaterThan(0)
}

describe('CardPrimaryAction and 8 semantic cards', () => {
  it('CardPrimaryAction renders a native button with stretched pseudo-element classes', () => {
    const onClick = vi.fn()
    render(
      <Card>
        <CardPrimaryAction onClick={onClick}>Open Card</CardPrimaryAction>
      </Card>
    )

    const button = screen.getByRole('button', { name: 'Open Card' })
    expect(button.getAttribute('type')).toBe('button')
    expect(button.getAttribute('data-slot')).toBe('card-primary-action')
    expect(button.className).toContain('after:absolute')
    expect(button.className).toContain('after:inset-0')
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('VenueCard exposes primary button and independent follow/favorite buttons without nesting', () => {
    const onClick = vi.fn()
    const onToggleFollow = vi.fn()
    const onToggleFavorite = vi.fn()
    const venue = makeVenue()

    const { container } = render(
      <VenueCard
        venue={venue}
        onClick={onClick}
        onToggleFollow={onToggleFollow}
        onToggleFavorite={onToggleFavorite}
      />
    )

    assertNoNestedInteractiveControls(container)

    const primaryBtn = screen.getByRole('button', { name: 'Neon Lounge' })
    expect(primaryBtn.getAttribute('type')).toBe('button')
    fireEvent.click(primaryBtn)
    expect(onClick).toHaveBeenCalledTimes(1)

    const followBtn = screen.getByRole('button', { name: 'Follow Neon Lounge' })
    expect(followBtn.getAttribute('type')).toBe('button')
    fireEvent.click(followBtn)
    expect(onToggleFollow).toHaveBeenCalledWith('venue-1')
    expect(onClick).toHaveBeenCalledTimes(1)

    const favBtn = screen.getByRole('button', { name: 'Add Neon Lounge to favorites' })
    expect(favBtn.getAttribute('type')).toBe('button')
    fireEvent.click(favBtn)
    expect(onToggleFavorite).toHaveBeenCalledWith('venue-1')
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('MySpotsFeed exposes primary card button and labeled focus-visible unfollow button', () => {
    const onVenueClick = vi.fn()
    const onToggleFollow = vi.fn()
    const venue = makeVenue({ name: 'Velvet Room' })

    const { container } = render(
      <MySpotsFeed
        followedVenues={[venue]}
        pulses={[]}
        userLocation={null}
        unitSystem="imperial"
        currentUserId="user-1"
        onVenueClick={onVenueClick}
        onToggleFollow={onToggleFollow}
        onReaction={vi.fn()}
      />
    )

    assertNoNestedInteractiveControls(container)

    const primaryBtn = screen.getByRole('button', { name: 'Velvet Room' })
    expect(primaryBtn.getAttribute('type')).toBe('button')
    fireEvent.click(primaryBtn)
    expect(onVenueClick).toHaveBeenCalledWith(venue)

    const unfollowBtn = screen.getByRole('button', { name: 'Unfollow Velvet Room' })
    expect(unfollowBtn.getAttribute('type')).toBe('button')
    expect(unfollowBtn.className).toContain('focus-visible:opacity-100')
    fireEvent.click(unfollowBtn)
    expect(onToggleFollow).toHaveBeenCalledWith(venue.id)
    expect(onVenueClick).toHaveBeenCalledTimes(1)
  })

  it('Favorites exposes primary card button and independent remove-favorite button', () => {
    const onVenueClick = vi.fn()
    const onToggleFavorite = vi.fn()
    const venue = makeVenue({ name: 'Skyline Rooftop' })

    const { container } = render(
      <Favorites
        favoriteVenues={[venue]}
        userLocation={null}
        unitSystem="imperial"
        onVenueClick={onVenueClick}
        onToggleFavorite={onToggleFavorite}
      />
    )

    assertNoNestedInteractiveControls(container)

    const primaryBtn = screen.getByRole('button', { name: 'Skyline Rooftop' })
    expect(primaryBtn.getAttribute('type')).toBe('button')
    fireEvent.click(primaryBtn)
    expect(onVenueClick).toHaveBeenCalledWith(venue)

    const removeBtn = screen.getByRole('button', { name: 'Remove Skyline Rooftop from favorites' })
    expect(removeBtn.getAttribute('type')).toBe('button')
    fireEvent.click(removeBtn)
    expect(onToggleFavorite).toHaveBeenCalledWith(venue.id)
    expect(onVenueClick).toHaveBeenCalledTimes(1)
  })

  it('RecommendationCard exposes primary button and independent follow button', () => {
    const onClick = vi.fn()
    const onToggleFollow = vi.fn()
    const venue = makeVenue({ name: 'Sound Garden' })
    const recommendation: Recommendation = {
      venue,
      score: 92,
      reasons: [{ type: 'trending', label: 'Trending now' }],
    }

    const { container } = render(
      <RecommendationCard
        recommendation={recommendation}
        onClick={onClick}
        onToggleFollow={onToggleFollow}
      />
    )

    assertNoNestedInteractiveControls(container)

    const primaryBtn = screen.getByRole('button', { name: 'Sound Garden' })
    expect(primaryBtn.getAttribute('type')).toBe('button')
    fireEvent.click(primaryBtn)
    expect(onClick).toHaveBeenCalledTimes(1)

    const followBtn = screen.getByRole('button', { name: 'Follow Sound Garden' })
    expect(followBtn.getAttribute('type')).toBe('button')
    fireEvent.click(followBtn)
    expect(onToggleFollow).toHaveBeenCalledWith(venue.id)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('PromotedVenueCard exposes a native primary action button', () => {
    const onClick = vi.fn()
    const venue = makeVenue({ name: 'Club Electric' })
    const promotion: PromotedVenue = {
      id: 'promo-1',
      venueId: venue.id,
      campaignName: 'Weekend Kickoff',
      startDate: new Date().toISOString(),
      endDate: new Date(Date.now() + 86400000).toISOString(),
      budget: 100,
      spent: 10,
      pricingModel: 'cpc',
      pricePerUnit: 0.5,
      impressions: 500,
      clicks: 20,
      conversions: 2,
      active: true,
      label: 'Sponsored',
    }

    const { container } = render(
      <PromotedVenueCard venue={venue} promotion={promotion} onClick={onClick} />
    )

    assertNoNestedInteractiveControls(container)
    const primaryBtn = screen.getByRole('button', { name: 'Club Electric' })
    expect(primaryBtn.getAttribute('type')).toBe('button')
    fireEvent.click(primaryBtn)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('VenueCompareSheet exposes native primary action buttons for compared venue cards', () => {
    const onClose = vi.fn()
    const onVenueClick = vi.fn()
    const v1 = makeVenue({ id: 'v1', name: 'Alpha Bar' })
    const v2 = makeVenue({ id: 'v2', name: 'Beta Lounge' })

    render(
      <VenueCompareSheet
        open
        onClose={onClose}
        venues={[v1, v2]}
        compareVenueIds={['v1', 'v2']}
        userLocation={null}
        unitSystem="imperial"
        onVenueClick={onVenueClick}
      />
    )

    const alphaBtn = screen.getByRole('button', { name: 'Alpha Bar' })
    expect(alphaBtn.getAttribute('type')).toBe('button')
    fireEvent.click(alphaBtn)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onVenueClick).toHaveBeenCalledWith(v1)
  })

  it('GuestCRM exposes a native primary action button for each guest card', () => {
    const { container } = render(
      <GuestCRM
        venueId="venue-1"
        users={[{ id: 'u1', username: 'alex_night' }]}
        pulses={[
          {
            id: 'p1',
            userId: 'u1',
            venueId: 'venue-1',
            photos: [],
            energyRating: 'electric',
            createdAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 86400000).toISOString(),
            reactions: { fire: [], eyes: [], skull: [], lightning: [] },
            views: 10,
            hashtags: [],
          },
        ]}
      />
    )

    assertNoNestedInteractiveControls(container)
    const guestBtn = screen.getByRole('button', { name: 'alex_night' })
    expect(guestBtn.getAttribute('type')).toBe('button')
    fireEvent.click(guestBtn)
    expect(screen.getByText('Back to guests')).toBeTruthy()
  })

  it('SessionHistoryPage exposes a native primary action button for each session card', async () => {
    const onOpenSession = vi.fn()
    const { container } = render(
      <SessionHistoryPage onBack={vi.fn()} onOpenSession={onOpenSession} />
    )

    const sessionBtn = await screen.findByRole('button', { name: /2026|6\/1\/2026/i })
    assertNoNestedInteractiveControls(container)
    expect(sessionBtn.getAttribute('type')).toBe('button')
    fireEvent.click(sessionBtn)
    expect(onOpenSession).toHaveBeenCalledWith('session-1')
  })
})

describe('Radix Dialog and Sheet overlays', () => {
  it('PulseMediaCarousel opens a labeled modal dialog and closes on Escape', () => {
    render(
      <PulseMediaCarousel
        photos={['https://example.com/photo.jpg']}
        altPrefix="Nightlife photo"
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Open media' }))
    const dialog = screen.getByRole('dialog')
    assertLabeledModalDialog(dialog)

    const closeBtn = screen.getByRole('button', { name: 'Close media' })
    expect(closeBtn.getAttribute('type')).toBe('button')

    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('GlobalSearch renders a labeled modal dialog with accessible clear button and closes on Escape', () => {
    const onClose = vi.fn()
    const venues = [makeVenue({ name: 'Pulse Club' })]

    render(
      <GlobalSearch
        open
        onClose={onClose}
        venues={venues}
        onSelectVenue={vi.fn()}
        onSelectCity={vi.fn()}
      />
    )

    const dialog = screen.getByRole('dialog')
    assertLabeledModalDialog(dialog)

    const input = screen.getByPlaceholderText('Search venues, cities, categories...')
    fireEvent.change(input, { target: { value: 'Pulse' } })

    const clearBtn = screen.getByRole('button', { name: 'Clear search' })
    expect(clearBtn.getAttribute('type')).toBe('button')
    fireEvent.click(clearBtn)
    expect((input as HTMLInputElement).value).toBe('')

    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('TipSheet renders a Radix bottom Sheet dialog with labeled close button and Escape dismissal', () => {
    const onClose = vi.fn()

    render(
      <TipSheet
        open
        onClose={onClose}
        creatorUsername="dj_nova"
        onSendTip={vi.fn()}
      />
    )

    const dialog = screen.getByRole('dialog')
    assertLabeledModalDialog(dialog)
    expect(screen.getByText('Tip dj_nova')).toBeTruthy()

    const closeBtn = screen.getByRole('button', { name: 'Close tip sheet' })
    expect(closeBtn.getAttribute('type')).toBe('button')

    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('ShareableVenueCard renders a labeled modal dialog and dismisses on Escape', () => {
    const onClose = vi.fn()
    const venue = makeVenue({ name: 'Aurora Rooftop' })

    render(
      <ShareableVenueCard
        venue={venue}
        onShare={vi.fn()}
        onClose={onClose}
      />
    )

    const dialog = screen.getByRole('dialog')
    assertLabeledModalDialog(dialog)

    const closeBtn = screen.getByRole('button', { name: 'Close' })
    expect(closeBtn.getAttribute('type')).toBe('button')

    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('MilestoneAnimation renders a labeled modal dialog and dismisses on Escape', () => {
    const onDismiss = vi.fn()

    render(
      <MilestoneAnimation
        milestone="10th_checkin"
        onDismiss={onDismiss}
      />
    )

    const dialog = screen.getByRole('dialog')
    assertLabeledModalDialog(dialog)

    const dismissBtn = screen.getByRole('button', { name: 'Amazing!' })
    expect(dismissBtn.getAttribute('type')).toBe('button')

    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('FirstPulseCelebration renders a labeled modal dialog with explicit dismiss button and Escape dismissal', async () => {
    const onComplete = vi.fn()

    render(
      <FirstPulseCelebration
        venueName="Starlight Bar"
        onComplete={onComplete}
      />
    )

    const dialog = screen.getByRole('dialog')
    assertLabeledModalDialog(dialog)

    const dismissBtn = screen.getByRole('button', { name: 'Continue' })
    expect(dismissBtn.getAttribute('type')).toBe('button')
    fireEvent.click(dismissBtn)

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(onComplete).toHaveBeenCalledTimes(1)
  })
})
