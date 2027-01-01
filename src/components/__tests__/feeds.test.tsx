// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

// ---------------------------------------------------------------------------
// Standard mocks
// ---------------------------------------------------------------------------

vi.mock('framer-motion', () => ({
  motion: new Proxy({}, {
    get: (_target, _prop) => {
      return ({ children, ...props }: any) => {
        const filteredProps: Record<string, unknown> = {}
        for (const [key, value] of Object.entries(props)) {
          if (!['initial','animate','exit','transition','whileHover','whileTap','whileInView','whileDrag','drag','dragConstraints','dragElastic','layout','layoutId','variants','custom','onAnimationComplete','style','dragSnapToOrigin','onDragEnd'].includes(key)) {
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
  useInView: () => true,
}))

// Vitest resolves named exports via Object.keys() at mock-load time, so a
// Proxy alone is insufficient — we must enumerate every icon the components
// under test import. The list is inlined inside the factory because vi.mock
// factories are hoisted and cannot reference top-level variables.
vi.mock('@phosphor-icons/react', () => {
  const icons = [
    'ArrowClockwise','ArrowCounterClockwise','ArrowDown','ArrowLeft','ArrowRight','ArrowSquareOut','ArrowUp','ArrowsClockwise',
    'ArrowsLeftRight','BeerBottle','Bell','BellSimple','BookmarkSimple','Buildings','Calendar','CalendarBlank',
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
    'PersonSimpleWalk','Phone','Play','Plus','Pulse','QrCode','Question','Quotes',
    'Ruler','Scales','Share','ShareNetwork','Shield','ShieldCheck','ShieldWarning','Skull',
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

vi.mock('@github/spark/hooks', () => ({
  useKV: (_key: string, defaultValue: any) => [defaultValue, vi.fn()],
}))

vi.mock('@/hooks/use-supabase-auth', () => ({
  useSupabaseAuth: () => ({
    session: null,
    user: null,
    profile: null,
    isLoading: false,
    isPlaceholder: true,
    authError: null,
    signIn: vi.fn(),
    signInWithOAuth: vi.fn(),
    signInWithOtp: vi.fn(),
    signOut: vi.fn(),
    updateProfile: vi.fn(),
  }),
}))

vi.mock('@/hooks/api/use-pulses', () => ({
  useLivePulsesInfinite: vi.fn(() => ({
    data: undefined,
    isFetched: false,
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
  })),
}))

// ---------------------------------------------------------------------------
// Component mocks (only for child components used by parents under test)
// ---------------------------------------------------------------------------

vi.mock('@/components/PulseCard', () => ({
  PulseCard: ({ pulse }: any) => (
    <div data-testid="pulse-card">{pulse.id}</div>
  ),
}))

vi.mock('@/components/PulseScore', () => ({
  PulseScore: ({ score }: any) => (
    <div data-testid="pulse-score">{score}</div>
  ),
}))

vi.mock('@/components/NotificationCard', () => ({
  NotificationCard: ({ notification, onClick }: any) => (
    <div data-testid="notification-card" onClick={onClick}>{notification.id}</div>
  ),
}))

// ---------------------------------------------------------------------------
// Lib mocks (use vi.fn() so they can be overridden per test)
// ---------------------------------------------------------------------------

const mockGroupNotifications = vi.fn().mockReturnValue([])
vi.mock('@/lib/notification-grouping', () => ({
  groupNotifications: (...args: any[]) => mockGroupNotifications(...args),
}))

const mockGenerateActivityDigest = vi.fn().mockReturnValue({ entries: [] })
vi.mock('@/lib/social-graph', () => ({
  generateActivityDigest: (...args: any[]) => mockGenerateActivityDigest(...args),
  formatSuggestionReason: (reason: any) =>
    reason.type === 'mutual_friends'
      ? `${reason.count} mutual friends`
      : 'Seen at same venues',
}))

vi.mock('@/lib/units', () => ({
  formatDistance: (d: number) => `${d.toFixed(1)} mi`,
}))

vi.mock('@/lib/stories', () => ({
  getStoryRings: (stories: any[], currentUserId: string) =>
    stories.map((s: any) => ({
      userId: s.userId,
      username: s.username,
      profilePhoto: undefined,
      hasUnviewed: !s.viewedBy.includes(currentUserId),
      stories: [s],
    })),
  STORY_REACTIONS: ['🔥', '⚡', '😍'],
}))

vi.mock('@/lib/pulse-engine', () => ({
  getEnergyLabel: () => 'Buzzing',
  formatTimeAgo: () => '5m ago',
}))

vi.mock('@/lib/content-moderation', () => ({}))

vi.mock('@/hooks/use-notification-settings', () => ({
  useNotificationSettings: () => ({
    settings: { groupReactions: true, groupFriendPulses: false, groupTrendingVenues: false },
    updateSettings: vi.fn(),
  }),
}))

// ---------------------------------------------------------------------------
// Static imports (after mocks)
// ---------------------------------------------------------------------------

import { NotificationFeed } from '@/components/NotificationFeed'
import { MySpotsFeed } from '@/components/MySpotsFeed'
import { StoryRing } from '@/components/StoryRing'
import { StoryViewer } from '@/components/StoryViewer'
import { FriendSuggestions } from '@/components/FriendSuggestions'

// ---------------------------------------------------------------------------
// Helper factories
// ---------------------------------------------------------------------------

function makeVenue(overrides: any = {}) {
  return {
    id: 'venue-1',
    name: 'Test Venue',
    location: { lat: 40.7, lng: -74.0, address: '123 Main St' },
    city: 'New York',
    state: 'NY',
    pulseScore: 75,
    category: 'Bar',
    lastPulseAt: new Date().toISOString(),
    ...overrides,
  }
}

function makeUser(overrides: any = {}) {
  return {
    id: 'user-1',
    username: 'testuser',
    friends: ['friend-1'],
    createdAt: new Date().toISOString(),
    ...overrides,
  }
}

function makePulse(overrides: any = {}) {
  return {
    id: 'pulse-1',
    userId: 'user-1',
    venueId: 'venue-1',
    photos: [],
    energyRating: 'buzzing' as const,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 5400000).toISOString(),
    reactions: { fire: [], eyes: [], skull: [], lightning: [] },
    views: 10,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// 1. NotificationFeed
// ---------------------------------------------------------------------------

describe('NotificationFeed', () => {
  it('renders All and Unread tabs when notifications exist', async () => {
    mockGroupNotifications.mockReturnValue([
      { id: 'n1', type: 'friend_pulse', read: false, createdAt: new Date().toISOString(), pulseId: 'p1', venueId: 'v1' },
    ])


    render(
      <NotificationFeed
        currentUser={makeUser()}
        pulses={[makePulse()]}
        venues={[makeVenue()]}
        onNotificationClick={vi.fn()}
      />
    )

    expect(screen.getByText('All')).toBeDefined()
    expect(screen.getByText(/Unread/)).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// 2. MySpotsFeed
// ---------------------------------------------------------------------------

describe('MySpotsFeed', () => {
  it('renders followed venues', async () => {

    const venues = [makeVenue(), makeVenue({ id: 'venue-2', name: 'Lounge B' })]

    render(
      <MySpotsFeed
        followedVenues={venues}
        pulses={[]}
        userLocation={null}
        unitSystem="imperial"
        currentUserId="user-1"
        onVenueClick={vi.fn()}
        onToggleFollow={vi.fn()}
        onReaction={vi.fn()}
      />
    )

    expect(screen.getByText('Test Venue')).toBeDefined()
    expect(screen.getByText('Lounge B')).toBeDefined()
  })

  it('shows empty state when no venues', async () => {

    render(
      <MySpotsFeed
        followedVenues={[]}
        pulses={[]}
        userLocation={null}
        unitSystem="imperial"
        currentUserId="user-1"
        onVenueClick={vi.fn()}
        onToggleFollow={vi.fn()}
        onReaction={vi.fn()}
      />
    )

    expect(screen.getByText('No Followed Venues Yet')).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// 3. StoryRing
// ---------------------------------------------------------------------------

describe('StoryRing', () => {
  it('renders story rings with usernames', async () => {

    const stories = [
      {
        id: 's1',
        userId: 'user-a',
        username: 'alice',
        venueId: 'venue-1',
        venueName: 'Test Venue',
        energyRating: 'buzzing' as const,
        photos: [],
        reactions: {},
        viewedBy: [],
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        viewCount: 0,
      },
      {
        id: 's2',
        userId: 'user-b',
        username: 'bob',
        venueId: 'venue-1',
        venueName: 'Test Venue',
        energyRating: 'chill' as const,
        photos: [],
        reactions: {},
        viewedBy: [],
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        viewCount: 0,
      },
    ]

    render(
      <StoryRing stories={stories as any} currentUserId="me" onStoryClick={vi.fn()} />
    )

    expect(screen.getByText('alice')).toBeDefined()
    expect(screen.getByText('bob')).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// 12. StoryViewer
// ---------------------------------------------------------------------------

describe('StoryViewer', () => {
  it('renders story viewer with close mechanism', async () => {

    const stories = [
      {
        id: 's1',
        userId: 'user-a',
        username: 'alice',
        venueId: 'venue-1',
        venueName: 'Cool Bar',
        energyRating: 'buzzing' as const,
        caption: 'Great vibes!',
        photos: [],
        reactions: { '🔥': [], '⚡': [], '😍': [], '🙌': [], '💀': [], '👀': [] },
        viewedBy: [],
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        viewCount: 5,
      },
    ]

    const onClose = vi.fn()

    render(
      <StoryViewer
        stories={stories as any}
        initialIndex={0}
        currentUserId="me"
        onClose={onClose}
        onReact={vi.fn()}
      />
    )

    expect(screen.getByText('Cool Bar')).toBeDefined()

    // Close button wraps the X icon
    const closeIcon = screen.getByTestId('icon-X')
    const closeButton = closeIcon.closest('button')
    expect(closeButton).not.toBeNull()
    fireEvent.click(closeButton!)
    expect(onClose).toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// 5. FriendSuggestions
// ---------------------------------------------------------------------------

describe('FriendSuggestions', () => {
  it('renders suggestion list with usernames and Add button', async () => {

    const suggestions = [
      {
        user: makeUser({ id: 'sug-1', username: 'charlie' }),
        reason: { type: 'mutual_friends' as const, count: 3 },
        score: 0.9,
      },
      {
        user: makeUser({ id: 'sug-2', username: 'dana' }),
        reason: { type: 'co_located' as const, venueCount: 2, venueName: 'Spot' },
        score: 0.7,
      },
    ]

    const onAddFriend = vi.fn()

    render(
      <FriendSuggestions suggestions={suggestions as any} onAddFriend={onAddFriend} />
    )

    expect(screen.getByText('charlie')).toBeDefined()
    expect(screen.getByText('dana')).toBeDefined()

    const addButtons = screen.getAllByText('Add')
    expect(addButtons.length).toBe(2)

    fireEvent.click(addButtons[0])
    expect(onAddFriend).toHaveBeenCalledWith('sug-1')
  })
})
