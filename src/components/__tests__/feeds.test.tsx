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

vi.mock('@/components/VenueCard', () => ({
  VenueCard: ({ venue, onClick }: any) => (
    <div data-testid="venue-card" onClick={onClick}>{venue.name}</div>
  ),
}))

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

vi.mock('@/components/RecommendationCard', () => ({
  RecommendationCard: ({ recommendation, onClick }: any) => (
    <div data-testid="recommendation-card" onClick={onClick}>{recommendation.venue.name}</div>
  ),
}))

// ---------------------------------------------------------------------------
// Lib mocks (use vi.fn() so they can be overridden per test)
// ---------------------------------------------------------------------------

const mockGetTrendingSections = vi.fn().mockReturnValue([])
vi.mock('@/lib/venue-trending', () => ({
  getTrendingSections: (...args: any[]) => mockGetTrendingSections(...args),
  calculateScoreVelocity: () => 0,
}))

const mockGetRecommendations = vi.fn().mockReturnValue([])
vi.mock('@/lib/venue-recommendations', () => ({
  getRecommendations: (...args: any[]) => mockGetRecommendations(...args),
}))

vi.mock('@/lib/promoted-discoveries', () => ({
  isPromotionActive: () => false,
  sortWithPromotions: (venues: any[]) => venues,
}))

vi.mock('@/lib/time-contextual-scoring', () => ({
  getDayType: () => 'weekday',
  getPeakCategories: () => [],
  getTimeOfDay: () => 'evening',
}))

vi.mock('@/lib/contextual-intelligence', () => ({
  getSmartVenueSort: (venues: any[]) => venues,
}))

const mockGetPersonalizedVenues = vi.fn().mockReturnValue([])
vi.mock('@/lib/personalization-engine', () => ({
  getPersonalizedVenues: (...args: any[]) => mockGetPersonalizedVenues(...args),
  getVenueRecommendationReason: () => 'Great vibe match',
}))

const mockGroupNotifications = vi.fn().mockReturnValue([])
vi.mock('@/lib/notification-grouping', () => ({
  groupNotifications: (...args: any[]) => mockGroupNotifications(...args),
  resolveGroupingPreferences: (settings?: {
    groupReactions?: boolean
    groupFriendPulses?: boolean
    groupTrendingVenues?: boolean
  }) => ({
    groupReactions: settings?.groupReactions ?? true,
    groupFriendPulses: settings?.groupFriendPulses ?? false,
    groupTrendingVenues: settings?.groupTrendingVenues ?? false,
  }),
}))

const mockGenerateActivityDigest = vi.fn().mockReturnValue({ entries: [] })
vi.mock('@/lib/social-graph', () => ({
  generateActivityDigest: (...args: any[]) => mockGenerateActivityDigest(...args),
  formatSuggestionReason: (reason: any) =>
    reason.type === 'mutual_friends'
      ? `${reason.count} mutual friends`
      : 'Seen at same venues',
}))

vi.mock('@/lib/venue-challenges', () => ({
  getActiveChallenges: (c: any[]) => c,
  getUserActiveChallenges: () => [],
  getChallengeTimeRemaining: () => ({ days: 1, hours: 5, expired: false }),
}))

vi.mock('@/lib/units', () => ({
  formatDistance: (d: number) => `${d.toFixed(1)} mi`,
}))

vi.mock('@/lib/performance-engine', () => ({
  calculateVisibleRange: () => ({ startIndex: 0, endIndex: 5 }),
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

vi.mock('@/lib/social-coordination', () => ({}))

// ---------------------------------------------------------------------------
// Static imports (after mocks)
// ---------------------------------------------------------------------------

import { TrendingSections } from '@/components/TrendingSections'
import { NotificationFeed } from '@/components/NotificationFeed'
import { MySpotsFeed } from '@/components/MySpotsFeed'
import { LiveActivityFeed } from '@/components/LiveActivityFeed'
import { FriendActivityTimeline } from '@/components/FriendActivityTimeline'
import { ChallengeFeed } from '@/components/ChallengeFeed'
import { RecommendationsSection } from '@/components/RecommendationsSection'
import { Favorites } from '@/components/Favorites'
import { StoryRing } from '@/components/StoryRing'
import { StoryViewer } from '@/components/StoryViewer'
import { VirtualizedList } from '@/components/VirtualizedList'
import { PullToRefresh } from '@/components/PullToRefresh'
import { FriendSuggestions } from '@/components/FriendSuggestions'
import ForYouFeed from '@/components/ForYouFeed'
import { TrendingTab } from '@/components/TrendingTab'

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
// 1. TrendingSections
// ---------------------------------------------------------------------------

describe('TrendingSections', () => {
  it('renders section titles', async () => {

    const sections = [
      { title: 'Trending Now', venues: [makeVenue()], description: 'Hot spots', updatedAt: new Date().toISOString() },
      { title: 'Just Popped Off', venues: [makeVenue({ id: 'v2', name: 'Club X' })], description: 'New energy', updatedAt: new Date().toISOString() },
    ]

    render(
      <TrendingSections
        sections={sections}
        userLocation={null}
        onVenueClick={vi.fn()}
        isFavorite={() => false}
        onToggleFavorite={vi.fn()}
      />
    )

    expect(screen.getByRole('heading', { name: 'Trending Now' })).toBeDefined()
    expect(screen.getByRole('heading', { name: 'Just Popped Off' })).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// 2. TrendingTab
// ---------------------------------------------------------------------------

describe('TrendingTab', () => {
  it('renders Trending and My Spots tabs', async () => {
    // Previous revisions attempted to stub child feed components inside this
    // describe block, but `vi.mock` calls hoist to the top of the module,
    // which globally replaced the real feed components and broke every other
    // test suite below. Render the real TrendingTab and assert against its
    // top-level tab chrome instead.
    render(
      <TrendingTab
        venues={[]}
        pulses={[]}
        pulsesWithUsers={[]}
        favoriteVenues={[]}
        followedVenues={[]}
        userLocation={null}
        unitSystem="imperial"
        currentUser={makeUser()}
        allUsers={[makeUser()]}
        trendingSubTab="trending"
        onSubTabChange={vi.fn()}
        onVenueClick={vi.fn()}
        onToggleFavorite={vi.fn()}
        onToggleFollow={vi.fn()}
        onReaction={vi.fn()}
        isFavorite={() => false}
        isFollowed={() => false}
      />
    )

    expect(screen.getByRole('heading', { name: 'Tonight' })).toBeDefined()
    expect(screen.getByRole('tab', { name: 'Tonight' })).toBeDefined()
    expect(screen.getByRole('tab', { name: 'My Spots' })).toBeDefined()
  })

  it('moves between Tonight views with arrow keys', () => {
    const onSubTabChange = vi.fn()
    render(
      <TrendingTab
        venues={[]}
        pulses={[]}
        pulsesWithUsers={[]}
        favoriteVenues={[]}
        followedVenues={[]}
        userLocation={null}
        unitSystem="imperial"
        currentUser={makeUser()}
        allUsers={[makeUser()]}
        trendingSubTab="trending"
        onSubTabChange={onSubTabChange}
        onVenueClick={vi.fn()}
        onToggleFavorite={vi.fn()}
        onToggleFollow={vi.fn()}
        onReaction={vi.fn()}
        isFavorite={() => false}
        isFollowed={() => false}
      />
    )

    fireEvent.keyDown(screen.getByRole('tablist', { name: 'Tonight views' }), { key: 'ArrowRight' })
    expect(onSubTabChange).toHaveBeenCalledWith('my-spots')
  })
})

// ---------------------------------------------------------------------------
// 3. NotificationFeed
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

  it('resolves the pulse author instead of currentUser on friend_pulse rows and passes shared grouping preferences', () => {
    mockGroupNotifications.mockClear()
    mockGroupNotifications.mockImplementation((items: unknown[]) => items)

    const currentUser = makeUser({ id: 'me-1', username: 'signedin' })
    const friendAuthor = makeUser({ id: 'friend-9', username: 'maya_live' })
    const venue = makeVenue({ id: 'venue-1', name: 'Neumos' })
    const pulseWithAuthor = {
      ...makePulse({ id: 'pulse-9', userId: 'friend-9', venueId: 'venue-1' }),
      user: friendAuthor,
      venue,
    }

    render(
      <NotificationFeed
        currentUser={currentUser}
        pulses={[pulseWithAuthor]}
        venues={[venue]}
        notifications={[
          {
            id: 'notif-friend-1',
            type: 'friend_pulse',
            userId: 'me-1',
            pulseId: 'pulse-9',
            venueId: 'venue-1',
            read: false,
            createdAt: new Date().toISOString(),
          },
        ]}
        onNotificationClick={vi.fn()}
      />
    )

    expect(mockGroupNotifications).toHaveBeenCalled()
    const [enriched, prefs] = mockGroupNotifications.mock.calls[0]
    expect(enriched[0].user?.username).toBe('maya_live')
    expect(enriched[0].pulse?.user?.username).toBe('maya_live')
    expect(prefs).toEqual({
      groupReactions: true,
      groupFriendPulses: false,
      groupTrendingVenues: false,
    })
  })
})

// ---------------------------------------------------------------------------
// 4. ForYouFeed
// ---------------------------------------------------------------------------

describe('ForYouFeed', () => {
  it('renders For You heading when venues are provided', async () => {
    mockGetPersonalizedVenues.mockReturnValue([
      { venue: makeVenue(), personalScore: 0.9, reasons: ['Great vibe'], distance: 0.5 },
    ])


    render(
      <ForYouFeed
        venues={[makeVenue()]}
        user={makeUser()}
        pulses={[makePulse()]}
        userLocation={{ lat: 40.7, lng: -74.0 }}
        onVenueClick={vi.fn()}
      />
    )

    expect(screen.getByText('For You')).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// 5. MySpotsFeed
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
// 6. LiveActivityFeed
// ---------------------------------------------------------------------------

describe('LiveActivityFeed', () => {
  it('renders activity feed heading', async () => {
    mockGenerateActivityDigest.mockReturnValue({
      entries: [
        {
          userId: 'friend-1',
          username: 'frienduser',
          venues: [{
            venueId: 'venue-1',
            venueName: 'Test Venue',
            energyRating: 'buzzing',
            timestamp: new Date().toISOString(),
          }],
        },
      ],
    })


    render(
      <LiveActivityFeed
        currentUser={makeUser()}
        allUsers={[makeUser(), makeUser({ id: 'friend-1', username: 'frienduser' })]}
        venues={[makeVenue()]}
        pulses={[makePulse()]}
        onVenueClick={vi.fn()}
      />
    )

    expect(screen.getByText('Friend Activity')).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// 7. FriendActivityTimeline
// ---------------------------------------------------------------------------

describe('FriendActivityTimeline', () => {
  it('renders timeline entries with usernames', async () => {

    const entries = [
      {
        userId: 'user-1',
        username: 'alice',
        venueId: 'venue-1',
        venueName: 'Test Venue',
        action: 'check_in' as const,
        timestamp: new Date().toISOString(),
        energyRating: 'buzzing' as const,
      },
      {
        userId: 'user-2',
        username: 'bob',
        venueId: 'venue-2',
        venueName: 'Club X',
        action: 'pulse' as const,
        timestamp: new Date().toISOString(),
      },
    ]

    render(
      <FriendActivityTimeline entries={entries} onVenueTap={vi.fn()} />
    )

    expect(screen.getByText('alice')).toBeDefined()
    expect(screen.getByText('bob')).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// 8. ChallengeFeed
// ---------------------------------------------------------------------------

describe('ChallengeFeed', () => {
  it('renders heading and challenge list', async () => {

    const challenges = [
      {
        id: 'ch-1',
        title: 'Friday Night Out',
        description: 'Post from the venue',
        venueId: 'venue-1',
        sponsorVenueName: 'Test Venue',
        challengeType: 'post-from-venue',
        startDate: new Date().toISOString(),
        endDate: new Date(Date.now() + 86400000).toISOString(),
        participants: [],
        maxParticipants: 50,
        entries: [],
        reward: { type: 'cash', value: 100, description: '$100 Cash' },
        requirements: { visitVenue: true, includePhoto: false },
        status: 'active',
      },
    ]

    render(
      <ChallengeFeed
        challenges={challenges as any}
        venues={[makeVenue()]}
        currentUserId="user-1"
        onBack={vi.fn()}
        onJoinChallenge={vi.fn()}
      />
    )

    expect(screen.getByText('Challenges')).toBeDefined()
    expect(screen.getByText('Friday Night Out')).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// 9. RecommendationsSection
// ---------------------------------------------------------------------------

describe('RecommendationsSection', () => {
  it('renders personalized recommendations heading', async () => {

    const recommendations = [
      { venue: makeVenue(), score: 0.85, reasons: ['Popular with friends'] },
      { venue: makeVenue({ id: 'v2', name: 'Spot B' }), score: 0.7, reasons: ['Near you'] },
    ]

    render(
      <RecommendationsSection
        recommendations={recommendations as any}
        onVenueClick={vi.fn()}
      />
    )

    expect(screen.getByText('Best next moves')).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// 10. Favorites
// ---------------------------------------------------------------------------

describe('Favorites', () => {
  it('renders favorite venue names', async () => {

    const venues = [
      makeVenue({ id: 'v1', name: 'Favorite Bar' }),
      makeVenue({ id: 'v2', name: 'Favorite Club' }),
    ]

    render(
      <Favorites
        favoriteVenues={venues}
        userLocation={null}
        unitSystem="imperial"
        onVenueClick={vi.fn()}
        onToggleFavorite={vi.fn()}
      />
    )

    expect(screen.getByText('Favorite Bar')).toBeDefined()
    expect(screen.getByText('Favorite Club')).toBeDefined()
  })

  it('shows empty state when no favorites', async () => {

    render(
      <Favorites
        favoriteVenues={[]}
        userLocation={null}
        unitSystem="imperial"
        onVenueClick={vi.fn()}
        onToggleFavorite={vi.fn()}
      />
    )

    expect(screen.getByText('Build your shortlist')).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// 11. StoryRing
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
// 13. VirtualizedList
// ---------------------------------------------------------------------------

describe('VirtualizedList', () => {
  it('renders visible items', async () => {

    const items = Array.from({ length: 20 }, (_, i) => `Item ${i}`)

    render(
      <VirtualizedList
        items={items}
        renderItem={(item) => <div>{item}</div>}
        itemHeight={50}
        containerHeight={300}
        overscan={2}
      />
    )

    // calculateVisibleRange mock returns { startIndex: 0, endIndex: 5 }
    expect(screen.getByText('Item 0')).toBeDefined()
    expect(screen.getByText('Item 5')).toBeDefined()
    expect(screen.queryByText('Item 10')).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// 14. PullToRefresh
// ---------------------------------------------------------------------------

describe('PullToRefresh', () => {
  it('renders children', async () => {

    render(
      <PullToRefresh onRefresh={async () => {}}>
        <p>Hello Content</p>
      </PullToRefresh>
    )

    expect(screen.getByText('Hello Content')).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// 15. FriendSuggestions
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
