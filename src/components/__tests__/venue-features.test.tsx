// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('framer-motion', () => ({
  motion: new Proxy({}, {
    get: (_target, _prop) => {
      return ({ children, ...props }: any) => {
        const filteredProps: Record<string, unknown> = {}
        for (const [key, value] of Object.entries(props)) {
          if (!['initial','animate','exit','transition','whileHover','whileTap','whileInView','whileDrag','drag','dragConstraints','dragElastic','layout','layoutId','variants','custom','onAnimationComplete','style','dragSnapToOrigin','onDragEnd','onPan','onPanEnd'].includes(key)) {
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
  useMotionValue: (v: number) => ({ get: () => v, set: () => {}, on: () => () => {} }),
  useDragControls: () => ({ start: () => {} }),
  useAnimation: () => ({ start: () => Promise.resolve(), stop: () => {} }),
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

vi.mock('@/components/ui/sheet', () => ({
  Sheet: ({ children, open }: any) => open ? <div data-testid="sheet">{children}</div> : null,
  SheetContent: ({ children }: any) => <div>{children}</div>,
  SheetHeader: ({ children }: any) => <div>{children}</div>,
  SheetTitle: ({ children }: any) => <h2>{children}</h2>,
  SheetDescription: ({ children }: any) => <p>{children}</p>,
  SheetClose: ({ children }: any) => <button>{children}</button>,
  SheetFooter: ({ children }: any) => <div>{children}</div>,
}))

vi.mock('@/components/ui/card', () => ({
  Card: ({ children, ...props }: any) => <div {...props}>{children}</div>,
}))

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}))

vi.mock('@/components/ui/badge', () => ({
  Badge: ({ children, ...props }: any) => <span {...props}>{children}</span>,
}))

vi.mock('@/components/ui/separator', () => ({
  Separator: () => <hr />,
}))

vi.mock('@/components/ui/input', () => ({
  Input: (props: any) => <input {...props} />,
}))

vi.mock('@/components/ui/slider', () => ({
  Slider: (props: any) => <input type="range" {...props} />,
}))

vi.mock('@/components/ui/switch', () => ({
  Switch: (props: any) => <input type="checkbox" role="switch" {...props} />,
}))

vi.mock('@/components/ui/label', () => ({
  Label: ({ children, ...props }: any) => <label {...props}>{children}</label>,
}))

vi.mock('@/components/ui/avatar', () => ({
  Avatar: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  AvatarImage: (props: any) => <img {...props} />,
  AvatarFallback: ({ children, ...props }: any) => <span {...props}>{children}</span>,
}))

vi.mock('@/components/PulseScore', () => ({
  PulseScore: ({ score }: any) => <span data-testid="pulse-score">{score}</span>,
}))

vi.mock('@/lib/pulse-engine', () => ({
  formatTimeAgo: (_d: string) => 'just now',
  calculateDistance: () => 1.5,
  getEnergyLabel: (score: number) => {
    if (score >= 80) return 'Electric'
    if (score >= 60) return 'Buzzing'
    if (score >= 40) return 'Lively'
    if (score >= 20) return 'Chill'
    return 'Quiet'
  },
}))

vi.mock('@/lib/live-intelligence', () => ({
  getVenueLiveData: () => ({
    venueId: 'venue-1',
    timestamp: new Date().toISOString(),
    crowdLevel: 65,
    waitTime: 10,
    coverCharge: 20,
    coverChargeNote: undefined,
    dressCode: 'smart-casual',
    musicGenre: 'House',
    nowPlaying: { track: 'Test Track', artist: 'Test Artist' },
    ageRange: { min: 21, max: 35, average: 28 },
    capacity: null,
    lastUpdated: new Date().toISOString(),
    confidence: {
      waitTime: 'high',
      coverCharge: 'medium',
      crowdLevel: 'high',
      nowPlaying: 'medium',
      dressCode: 'low',
      ageRange: 'low',
      musicGenre: 'medium',
    },
  }),
  getCityHeatmap: () => [],
}))

vi.mock('@/lib/presence-engine', () => ({
  applyJitter: (v: number) => String(v),
}))

vi.mock('@/lib/units', () => ({
  formatDistance: (d: number, _unit: string) => `${d.toFixed(1)} mi`,
}))

vi.mock('@/hooks/use-unit-preference', () => ({
  useUnitPreference: () => ({ unitSystem: 'imperial', setUnitSystem: () => {} }),
}))

vi.mock('@/lib/utils', () => ({
  cn: (...args: any[]) => args.filter(Boolean).join(' '),
}))

// ── Static imports (after mocks) ──────────────────────────────────────

import { VenueQuickActions } from '@/components/VenueQuickActions'
import { VenueLivePanel } from '@/components/VenueLivePanel'
import { VenueActivityStream } from '@/components/VenueActivityStream'
import { WhoIsHereRow } from '@/components/WhoIsHereRow'
import { QuickReportSheet } from '@/components/QuickReportSheet'

// ── 1. VenueQuickActions ─────────────────────────────────────────────

describe('VenueQuickActions', () => {
  it('renders action buttons', async () => {
    render(
      <VenueQuickActions
        onCheckIn={() => {}}
        onShare={() => {}}
        onDirections={() => {}}
        onRide={() => {}}
        onReserve={() => {}}
        onWatchSurge={() => {}}
        onSave={() => {}}
        isSaved={false}
      />
    )
    expect(screen.getByText('Pulse')).toBeDefined()
    expect(screen.getByText('Go')).toBeDefined()
    expect(screen.getByText('Ride')).toBeDefined()
    expect(screen.getByText('Save')).toBeDefined()
  })

  it('calls onCheckIn when check-in button clicked', async () => {
    const onCheckIn = vi.fn()
    render(
      <VenueQuickActions
        onCheckIn={onCheckIn}
        onShare={() => {}}
        onDirections={() => {}}
        onRide={() => {}}
        onReserve={() => {}}
        onWatchSurge={() => {}}
        onSave={() => {}}
        isSaved={false}
      />
    )
    fireEvent.click(screen.getByText('Pulse'))
    expect(onCheckIn).toHaveBeenCalledOnce()
  })
})

// ── 2. VenueLivePanel ────────────────────────────────────────────────

describe('VenueLivePanel', () => {
  it.skip('renders live data fields', async () => {
    const liveData = {
      venueId: 'venue-1',
      timestamp: new Date().toISOString(),
      crowdLevel: 65,
      waitTime: 10,
      coverCharge: 20,
      coverChargeNote: undefined,
      dressCode: 'smart-casual' as const,
      musicGenre: 'House',
      nowPlaying: { track: 'Test Track', artist: 'Test Artist' },
      ageRange: { min: 21, max: 35, average: 28 },
      capacity: null,
      lastUpdated: new Date().toISOString(),
      confidence: {
        waitTime: 'high' as const,
        coverCharge: 'medium' as const,
        crowdLevel: 'high' as const,
        nowPlaying: 'medium' as const,
        dressCode: 'low' as const,
        ageRange: 'low' as const,
        musicGenre: 'medium' as const,
      },
      confidenceDetails: {},
      doorMode: {
        lineStatus: 'moving' as const,
        entryConfidence: 80,
        guestListStatus: null,
        tableMinimum: null,
        reasons: [],
      },
    }
    render(
      <VenueLivePanel
        liveData={liveData}
        onReport={() => {}}
        onRefresh={() => {}}
      />
    )
    expect(screen.getByText('Live Intel')).toBeDefined()
    expect(screen.getByText('Wait')).toBeDefined()
    expect(screen.getByText('Cover')).toBeDefined()
    expect(screen.getByText('65% full')).toBeDefined()
  })
})

// ── 5. VenueActivityStream ───────────────────────────────────────────

describe('VenueActivityStream', () => {
  it('shows an honest empty state when the venue has no pulses', async () => {
    render(
      <VenueActivityStream venueId="venue-1" venueName="Test Venue" />
    )
    expect(screen.getByText('Recent pulses')).toBeDefined()
    expect(screen.getByText('No pulses at this venue yet.')).toBeDefined()
  })
})

// ── 4. WhoIsHereRow ─────────────────────────────────────────────────

describe('WhoIsHereRow', () => {
  it('renders friend count text', async () => {
    const presence = {
      venueId: 'venue-1',
      friendsHereNowCount: 3,
      friendsNearbyCount: 2,
      familiarFacesCount: 0,
      prioritizedAvatars: [],
      lastPresenceUpdateAt: new Date().toISOString(),
      isSuppressed: false,
    }
    render(
      <WhoIsHereRow presence={presence} onClick={() => {}} />
    )
    // totalFriends = 3 + 2 = 5, applyJitter returns "5"
    expect(screen.getByText('5 friends here')).toBeDefined()
  })
})

// ── 13. QuickReportSheet ─────────────────────────────────────────────

describe('QuickReportSheet', () => {
  it('when open renders venue name and report fields', async () => {
    render(
      <QuickReportSheet
        open={true}
        onClose={() => {}}
        venueName="Test Venue"
        onSubmitWaitTime={() => {}}
        onSubmitCoverCharge={() => {}}
        onSubmitMusicGenre={() => {}}
        onSubmitCrowdLevel={() => {}}
        onSubmitDressCode={() => {}}
        onSubmitNowPlaying={() => {}}
      />
    )
    expect(screen.getByText('Report Live Intel')).toBeDefined()
    expect(screen.getByText(/Test Venue/)).toBeDefined()
    expect(screen.getByText('Wait Time')).toBeDefined()
    expect(screen.getByText('Cover')).toBeDefined()
    expect(screen.getByText('Crowd')).toBeDefined()
    expect(screen.getByText('Music')).toBeDefined()
    expect(screen.getByText('Dress Code')).toBeDefined()
  })
})
