// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('framer-motion', () => ({
  motion: new Proxy({}, {
    get: (_target, _prop) => {
      return ({ children, ...props }: any) => {
        const filteredProps: Record<string, unknown> = {}
        for (const [key, value] of Object.entries(props)) {
          if (!['initial','animate','exit','transition','whileHover','whileTap','whileInView','whileDrag','drag','dragConstraints','dragElastic','layout','layoutId','variants','custom','onAnimationComplete','style'].includes(key)) {
            if (typeof value !== 'function' || key.startsWith('on')) {
              filteredProps[key] = value
            }
          }
        }
        return <div {...filteredProps}>{children}</div>
      }
    }
  }),
  AnimatePresence: ({ children }: any) => <>{children}</>,
  useSpring: (v: number) => ({ get: () => v, set: () => {} }),
  useTransform: (_: any, fn: any) => ({ get: () => (fn ? fn(0) : 0) }),
  useMotionValue: (v: number) => ({ get: () => v, set: () => {} }),
}))

// Vitest resolves named exports via Object.keys() at mock-load time, so a
// Proxy alone is insufficient — we must enumerate every icon the components
// under test import. The list is inlined inside the factory because vi.mock
// factories are hoisted and cannot reference top-level variables.
vi.mock('@phosphor-icons/react', () => {
  const icons = [
    'ArrowClockwise','ArrowCounterClockwise','ArrowDown','ArrowLeft','ArrowRight','ArrowSquareOut','ArrowUp','ArrowsClockwise',
    'ArrowsLeftRight','BeerBottle','Bell','BellSimple','BookmarkSimple','Broadcast','Buildings','Calendar','CalendarBlank',
    'CalendarCheck','Camera','Car','CarProfile','CaretDown','CaretLeft','CaretRight','CaretUp',
    'ChartBar','ChartLine','ChatCircle','ChatText','Check','CheckCircle','CircleNotch','Clock',
    'ClockAfternoon','CloudRain','Coffee','Compass','Confetti','Copy','Crown','CurrencyDollar',
    'CursorClick','Diamond','DownloadSimple','Envelope','EnvelopeSimple','Export','Eye','EyeSlash',
    'Eyeglasses','Faders','Fire','Flag','Flame','Footprints','ForkKnife','FunnelSimple',
    'Gear','GearSix','Globe','Handshake','Hash','HashStraight','Heart','HeartStraight',
    'House','Info','InstagramLogo','Lightbulb','Lightning','Link','LinkSimple','ListChecks',
    'Lock','LockSimple','MagnifyingGlass','MapPin','MapPinArea','MapTrifold','Martini','Medal',
    'Megaphone','Microphone','MicrophoneSlash','Minus','Moon','MusicNote','MusicNotes','NavigationArrow',
    'NotePencil','PaintBrush','Palette','PaperPlaneRight','PaperPlaneTilt','Path','Pause','PencilSimple',
    'PersonSimpleWalk','Phone','Play','Plus','Pulse',    'QrCode','Question','Quotes','Queue','Ruler','Scales','Share','ShareNetwork','Shield','ShieldCheck','ShieldWarning','Skull',
    'SlidersHorizontal','Snowflake','Sparkle','SpeakerSimpleHigh','SpeakerSimpleLow','SpeakerSimpleNone','Star','Storefront',
    'Sun','TShirt','Tag','ThermometerHot','Ticket','Timer','Translate','Trash',
    'TrendDown','TrendUp','Trophy','User','UserCircle','UserPlus','Users','UsersFour',
    'UsersThree','VideoCamera','Warning','WarningCircle','WifiHigh','WifiSlash','Wrench','X',
  ]
  const exports: Record<string, any> = {}
  for (const name of icons) {
    exports[name] = (props: any) => <span data-testid={`icon-${name}`} {...props} />
  }
  return exports
})

// ── Shared mocks ──────────────────────────────────────────────

vi.mock('@/lib/pulse-engine', () => ({
  formatTimeAgo: () => '5m ago',
  getEnergyLabel: (score: number) => {
    if (score >= 75) return 'Electric'
    if (score >= 50) return 'Buzzing'
    if (score >= 25) return 'Chill'
    return 'Dead'
  },
  getEnergyColor: () => '#ff00ff',
  calculateDistance: () => 1,
}))

vi.mock('@/lib/credibility', () => ({
  getUserTrustBadges: () => [],
}))

vi.mock('@/lib/sharing', () => ({
  getPulseDeepLink: () => 'https://pulse.app/p/1',
}))

vi.mock('@/components/ReportDialog', () => ({
  ReportDialog: (_props: any) => <div data-testid="report-dialog" />,
}))

vi.mock('@/components/ShareSheet', () => ({
  ShareSheet: (_props: any) => <div data-testid="share-sheet" />,
}))

vi.mock('@/hooks/use-unit-preference', () => ({
  useUnitPreference: () => ({ unitSystem: 'imperial' }),
}))

vi.mock('@/lib/venue-trending', () => ({
  getPreTrendingLabel: () => 'Warming Up',
}))

vi.mock('@/lib/time-contextual-scoring', () => ({
  getContextualLabel: () => '',
  getTimeOfDay: () => 'evening',
  getPeakConfig: () => ({}),
  normalizeCategoryKeyPublic: (c: string) => c,
}))

vi.mock('@/lib/units', () => ({
  formatDistance: () => '0.5 mi',
}))

vi.mock('@/components/PulseScore', () => ({
  PulseScore: ({ score }: any) => <span data-testid="pulse-score">{score}</span>,
}))

vi.mock('@/lib/events', () => ({
  getRSVPCounts: () => ({ going: 5, interested: 3, not_going: 0 }),
  getUserRSVP: () => null,
  EVENT_CATEGORIES: [
    { value: 'dj_set', label: 'DJ Set', emoji: '🎧' },
    { value: 'happy_hour', label: 'Happy Hour', emoji: '🍸' },
    { value: 'other', label: 'Other', emoji: '✨' },
  ],
}))

vi.mock('@/lib/achievements', () => ({
  getAchievementById: (id: string) => ({
    id,
    name: 'Explorer',
    description: 'Visit 10 venues',
    icon: '🗺️',
    category: 'exploration',
    tier: 'bronze',
    requirement: 10,
  }),
}))

vi.mock('@/lib/promoted-discoveries', () => ({
  isPromotionActive: () => true,
  getCampaignMetrics: () => ({
    impressions: 100,
    clicks: 10,
    conversions: 2,
    ctr: 10,
    conversionRate: 20,
    costPerConversion: 5,
    spent: 10,
    remaining: 90,
  }),
}))

vi.mock('@/lib/venue-recommendations', () => ({}))

vi.mock('@/hooks/use-haptics', () => ({
  useHaptics: () => ({
    triggerLight: vi.fn(),
    triggerMedium: vi.fn(),
    triggerHeavy: vi.fn(),
  }),
}))

vi.mock('@/lib/utils', () => ({
  cn: (...args: any[]) => args.filter(Boolean).join(' '),
}))

// ── Static imports (after mocks) ──────────────────────────────

import { PulseCard } from '@/components/PulseCard'
import { NotificationCard } from '@/components/NotificationCard'
import { EventCard } from '@/components/EventCard'
import { NightRecapCard } from '@/components/NightRecapCard'
import VenueMemoryCard from '@/components/VenueMemoryCard'
import { AchievementBadge } from '@/components/AchievementBadge'

// ── Helper factories ──────────────────────────────────────────

function makeVenue(overrides: Partial<import('@/lib/types').Venue> = {}): import('@/lib/types').Venue {
  return {
    id: 'venue-1',
    name: 'Test Venue',
    location: { lat: 40.7128, lng: -74.006, address: '123 Main St' },
    city: 'New York',
    state: 'NY',
    pulseScore: 65,
    category: 'Bar',
    lastPulseAt: new Date().toISOString(),
    ...overrides,
  }
}

function makeUser(overrides: Partial<import('@/lib/types').User> = {}): import('@/lib/types').User {
  return {
    id: 'user-1',
    username: 'testuser',
    friends: ['friend-1', 'friend-2'],
    createdAt: '2025-01-01T00:00:00Z',
    ...overrides,
  }
}

function makePulse(overrides: Partial<import('@/lib/types').PulseWithUser> = {}): import('@/lib/types').PulseWithUser {
  const venue = makeVenue()
  const user = makeUser()
  return {
    id: 'pulse-1',
    userId: user.id,
    venueId: venue.id,
    photos: ['https://example.com/photo.jpg'],
    energyRating: 'buzzing',
    caption: 'Great vibes tonight!',
    hashtags: ['nightlife'],
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
    reactions: {
      fire: ['u1', 'u2'],
      eyes: ['u3'],
      skull: [],
      lightning: ['u4', 'u5', 'u6'],
    },
    views: 42,
    user,
    venue,
    ...overrides,
  }
}

// ── 1. PulseCard ──────────────────────────────────────────────

describe('PulseCard', () => {
  it('renders username, energy badge, caption, and reaction counts', () => {
    const pulse = makePulse()
    render(<PulseCard pulse={pulse} />)

    expect(screen.getAllByText('testuser').length).toBeGreaterThanOrEqual(1)
    // Energy badge label
    expect(screen.getByText(/Buzzing/)).toBeTruthy()
    expect(screen.getByText('Great vibes tonight!')).toBeTruthy()

    // Reaction counts
    expect(screen.getByText('2')).toBeTruthy() // fire
    expect(screen.getByText('1')).toBeTruthy() // eyes
    expect(screen.getByText('3')).toBeTruthy() // lightning
  })

  it('shows "Sending..." badge when isPending', () => {
    const pulse = makePulse({ isPending: true })
    render(<PulseCard pulse={pulse} />)

    expect(screen.getByText(/Sending/)).toBeTruthy()
  })

  it('shows "Failed" badge when uploadError', () => {
    const pulse = makePulse({ uploadError: true })
    render(<PulseCard pulse={pulse} />)

    expect(screen.getByText('Failed')).toBeTruthy()
  })

  it('calls onReaction when clicking fire button', () => {
    const onReaction = vi.fn()
    const pulse = makePulse()
    render(<PulseCard pulse={pulse} onReaction={onReaction} />)

    const fireButton = screen.getByLabelText(/React with fire/i)
    fireEvent.click(fireButton)
    expect(onReaction).toHaveBeenCalledWith('fire')
  })
})

// ── 2. NotificationCard ───────────────────────────────────────

describe('NotificationCard', () => {
  it('renders friend_pulse notification with username and venue name', () => {
    const notification = {
      id: 'n1',
      type: 'friend_pulse' as const,
      userId: 'user-1',
      createdAt: new Date().toISOString(),
      read: false,
      user: makeUser({ username: 'alice' }),
      pulse: makePulse(),
      venue: makeVenue({ name: 'Cool Bar' }),
    }

    render(<NotificationCard notification={notification} />)

    expect(screen.getByText('alice')).toBeTruthy()
    expect(screen.getByText('Cool Bar')).toBeTruthy()
  })

  it('renders trending_venue notification', () => {
    const notification = {
      id: 'n2',
      type: 'trending_venue' as const,
      userId: 'user-1',
      createdAt: new Date().toISOString(),
      read: false,
      venue: makeVenue({ name: 'Hot Spot' }),
    }

    render(<NotificationCard notification={notification} />)

    expect(screen.getByText('Hot Spot')).toBeTruthy()
    expect(screen.getByText(/trending/)).toBeTruthy()
  })

  it('returns null for notification with missing data', () => {
    const notification = {
      id: 'n3',
      type: 'friend_pulse' as const,
      userId: 'user-1',
      createdAt: new Date().toISOString(),
      read: false,
      // Missing user, pulse, venue — should return null
    }

    const { container } = render(<NotificationCard notification={notification} />)
    expect(container.innerHTML).toBe('')
  })
})

// ── 4. EventCard ──────────────────────────────────────────────

describe('EventCard', () => {
  it('renders event title and venue name', () => {
    const event = {
      id: 'evt-1',
      venueId: 'venue-1',
      createdByUserId: 'user-1',
      title: 'Friday DJ Night',
      description: 'Best beats in town',
      category: 'dj_set' as const,
      startTime: new Date(Date.now() + 3600000).toISOString(),
      endTime: new Date(Date.now() + 7200000).toISOString(),
      rsvps: {},
      createdAt: new Date().toISOString(),
    }

    render(
      <EventCard
        event={event}
        venueName="Test Venue"
        currentUserId="user-1"
        onRSVP={vi.fn()}
      />
    )

    expect(screen.getByText('Friday DJ Night')).toBeTruthy()
    expect(screen.getByText('Test Venue')).toBeTruthy()
  })

  it('calls onRSVP when Going button clicked', () => {
    const onRSVP = vi.fn()
    const event = {
      id: 'evt-1',
      venueId: 'venue-1',
      createdByUserId: 'user-1',
      title: 'Friday DJ Night',
      description: 'Best beats',
      category: 'dj_set' as const,
      startTime: new Date(Date.now() + 3600000).toISOString(),
      endTime: new Date(Date.now() + 7200000).toISOString(),
      rsvps: {},
      createdAt: new Date().toISOString(),
    }

    render(
      <EventCard
        event={event}
        venueName="Test Venue"
        currentUserId="user-1"
        onRSVP={onRSVP}
      />
    )

    fireEvent.click(screen.getByText('Going'))
    expect(onRSVP).toHaveBeenCalledWith('evt-1', 'going')
  })
})

// ── 4. NightRecapCard ─────────────────────────────────────────

describe('NightRecapCard', () => {
  it('renders date and venue list', () => {
    const recap = {
      date: '2025-12-20',
      venuesVisited: [
        { id: 'v1', name: 'Club Alpha', peakEnergy: 'electric' as const },
        { id: 'v2', name: 'Bar Beta', peakEnergy: 'buzzing' as const },
      ],
      friendsEncountered: ['f1', 'f2'],
      totalPulses: 5,
      topVibe: 'electric' as const,
    }

    render(<NightRecapCard recap={recap} />)

    // Date is formatted as "Saturday, Dec 20"
    expect(screen.getByText(/Dec 20/)).toBeTruthy()
    expect(screen.getByText('Club Alpha')).toBeTruthy()
    expect(screen.getByText('Bar Beta')).toBeTruthy()
  })
})

// ── 5. VenueMemoryCard ───────────────────────────────────────

describe('VenueMemoryCard', () => {
  it('renders memory info when user has history', () => {
    const venue = makeVenue()
    const user = makeUser({
      venueCheckInHistory: { 'venue-1': 5 },
    })
    const pulses = [
      {
        id: 'p1',
        userId: 'user-1',
        venueId: 'venue-1',
        photos: [],
        energyRating: 'buzzing' as const,
        createdAt: new Date(Date.now() - 3600000).toISOString(),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        reactions: { fire: [], eyes: [], skull: [], lightning: [] },
        views: 10,
        hashtags: [],
      },
    ]

    render(<VenueMemoryCard venue={venue} user={user} pulses={pulses} />)

    // The component renders "You were here <time ago>"
    expect(screen.getByText(/You were here/)).toBeTruthy()
  })
})

// ── 6. AchievementBadge & AchievementShowcase ────────────────

describe('AchievementBadge', () => {
  it('renders badge', () => {
    const userAchievement = {
      achievementId: 'explorer_10' as const,
      userId: 'user-1',
      unlockedAt: '2025-06-01T00:00:00Z',
      progress: 10,
      showcased: true,
    }

    render(<AchievementBadge userAchievement={userAchievement} />)

    // Renders the achievement name
    expect(screen.getByText('Explorer')).toBeTruthy()
  })
})
