import { useState, useEffect, useMemo, useCallback, useRef, createContext, useContext, type ReactNode } from 'react'
import { useLocalPreference } from '@/hooks/use-local-preference'
import type {
  Venue,
  Pulse,
  User,
  Notification,
  Hashtag,
  PulseWithUser,
} from '@/lib/types'
import { PulseStory } from '@/lib/stories'
import { VenueEvent } from '@/lib/events'
import { Crew, CrewCheckIn } from '@/lib/crew-mode'
import { PulsePlaylist } from '@/lib/playlists'
import type { PromotedVenue } from '@/lib/promoted-discoveries'
import { ContentReport, UserBlock, UserMute, filterModeratedPulses } from '@/lib/content-moderation'
import {
  calculatePulseScore,
  getVenuesByProximity,
} from '@/lib/pulse-engine'
import { initHighContrast } from '@/lib/accessibility'
import { useUnitPreference } from '@/hooks/use-unit-preference'
import { useNotificationSettings } from '@/hooks/use-notification-settings'
import { useRealtimeLocation } from '@/hooks/use-realtime-location'
import { useVenueSurgeTracker } from '@/hooks/use-venue-surge-tracker'
import { unreadYouBadgeCount } from '@/lib/in-app-notify'
import { isFeatureEnabled } from '@/lib/feature-flags'
import { initializeSeededHashtags, applyHashtagDecay } from '@/lib/seeded-hashtags'
import { calculateScoreVelocity, TRENDING_THRESHOLDS } from '@/lib/venue-trending'
import { fetchEventsFromApi } from '@/lib/server-api'
import { listCatalogEvents } from '@/lib/data/events'
import { catalogEventsToVenueEvents } from '@/lib/events-tonight'
import { fetchPulsesFromSupabase } from '@/lib/supabase-api'
import { hasSupabaseConfig, supabase } from '@/lib/supabase'
import { trackEvent, trackError, trackPerformance } from '@/lib/analytics'
import { toast } from 'sonner'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { TabId } from '@/components/BottomNav'
import { useSupabaseAuth } from '@/hooks/use-supabase-auth'
import { useRealtimeSubscription, type FollowRealtimeChange } from '@/hooks/use-realtime-subscription'
import { loadSimulatedLocation } from '@/lib/prototype-catalog'
import { filterVenuesByLaunchedMarkets, parseLaunchedCities } from '@/lib/geo-launch'
import { loadCityCatalog } from '@/lib/city-catalog'
import { filterTonightCatalog } from '@/lib/catalog-quality'
import {
  listSelectableCoastCities,
  resolveSelectedCoastCity,
  type CoastCity,
} from '@/lib/coast-cities'
import {
  getMarketByKey,
  getVenuesForMarket,
  type UsMarket,
} from '@/lib/us-markets'
import { fetchProfilesByIds } from '@/lib/auth-profile'
import { FollowData, hasSupabaseEnv, NotificationData, PulseData, USE_SUPABASE_BACKEND, VenueFollowData } from '@/lib/data'
import {
  isServerNotificationId,
  mergeServerNotifications,
  notificationsQueryKey,
} from '@/lib/data/notifications'
import { mapPulseReportsToContentReports, mergeInboxReports } from '@/lib/owner-inbox'

export type SubPage =
  | 'events'
  | 'crews'
  | 'achievements'
  | 'insights'
  | 'neighborhoods'
  | 'playlists'
  | 'settings'
  | 'integrations'
  | 'moderation'
  | 'owner-dashboard'
  | 'challenges'
  | 'my-tickets'
  | 'night-planner'
  | null

export function placeholderPulseAuthor(userId: string): User {
  return {
    id: userId,
    username: `guest_${userId.replace(/-/g, '').slice(0, 8)}`,
    profilePhoto: `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(userId)}`,
    friends: [],
    createdAt: new Date().toISOString(),
  }
}

/** Live presence uses real pulse authors. Demo people are not injected. */
export const ALL_USERS: User[] = []

export interface AppState {
  // Navigation
  activeTab: TabId
  setActiveTab: (tab: TabId) => void
  selectedVenue: Venue | null
  setSelectedVenue: (v: Venue | null) => void
  subPage: SubPage
  setSubPage: (p: SubPage) => void

  // Onboarding
  hasCompletedOnboarding: boolean | undefined
  setHasCompletedOnboarding: (v: boolean) => void

  // Data
  venues: Venue[] | undefined
  setVenues: (fn: ((v: Venue[] | undefined) => Venue[]) | Venue[]) => void
  /** Keep a shared room writable without putting it on the selected city's map. */
  pinWritableVenue: (venue: Venue) => void
  pulses: Pulse[] | undefined
  setPulses: (fn: ((p: Pulse[] | undefined) => Pulse[]) | Pulse[]) => void
  notifications: Notification[] | undefined
  setNotifications: (fn: ((n: Notification[] | undefined) => Notification[]) | Notification[]) => void
  markNotificationsRead: (ids: string[]) => Promise<void>
  markAllNotificationsRead: () => Promise<void>
  hashtags: Hashtag[] | undefined
  setHashtags: (fn: ((h: Hashtag[] | undefined) => Hashtag[]) | Hashtag[]) => void
  stories: PulseStory[] | undefined
  setStories: (fn: ((s: PulseStory[] | undefined) => PulseStory[]) | PulseStory[]) => void
  events: VenueEvent[] | undefined
  setEvents: (fn: ((e: VenueEvent[] | undefined) => VenueEvent[]) | VenueEvent[]) => void
  crews: Crew[] | undefined
  setCrews: (fn: ((c: Crew[] | undefined) => Crew[]) | Crew[]) => void
  crewCheckIns: CrewCheckIn[] | undefined
  setCrewCheckIns: (fn: ((c: CrewCheckIn[] | undefined) => CrewCheckIn[]) | CrewCheckIn[]) => void
  playlists: PulsePlaylist[] | undefined
  setPlaylists: (fn: ((p: PulsePlaylist[] | undefined) => PulsePlaylist[]) | PulsePlaylist[]) => void
  promotions: PromotedVenue[] | undefined
  setPromotions: (fn: ((p: PromotedVenue[] | undefined) => PromotedVenue[]) | PromotedVenue[]) => void
  contentReports: ContentReport[] | undefined
  setContentReports: (fn: ((r: ContentReport[] | undefined) => ContentReport[]) | ContentReport[]) => void
  userBlocks: UserBlock[] | undefined
  setUserBlocks: (fn: ((b: UserBlock[] | undefined) => UserBlock[]) | UserBlock[]) => void
  userMutes: UserMute[] | undefined

  // User
  currentUser: User | undefined
  setCurrentUser: (fn: ((u: User | undefined) => User) | User) => void

  // Location
  userLocation: { lat: number; lng: number } | null
  locationName: string
  locationError: string | undefined
  isTracking: boolean
  realtimeLocation: { lat: number; lng: number; accuracy?: number; heading?: number } | null
  locationPermissionDenied: boolean
  setLocationPermissionDenied: (v: boolean) => void
  simulatedLocation: { lat: number; lng: number } | null
  setSimulatedLocation: (v: { lat: number; lng: number } | null) => void
  selectedMarketKey: string
  setSelectedMarketKey: (v: string) => void
  selectedMarket: UsMarket | null
  availableMarkets: UsMarket[]
  coastCities: CoastCity[]

  // Preferences
  unitSystem: 'imperial' | 'metric'
  notificationSettings: ReturnType<typeof useNotificationSettings>['settings']

  // Feature flags
  integrationsEnabled: boolean
  socialDashboardEnabled: boolean

  // UI state
  createDialogOpen: boolean
  setCreateDialogOpen: (v: boolean) => void
  venueForPulse: Venue | null
  setVenueForPulse: (v: Venue | null) => void
  showAdminDashboard: boolean
  setShowAdminDashboard: (v: boolean) => void
  trendingSubTab: 'trending' | 'my-spots'
  setTrendingSubTab: (v: 'trending' | 'my-spots') => void
  storyViewerOpen: boolean
  setStoryViewerOpen: (v: boolean) => void
  storyViewerStories: PulseStory[]
  setStoryViewerStories: (v: PulseStory[]) => void
  integrationVenue: Venue | null
  setIntegrationVenue: (v: Venue | null) => void
  presenceSheetOpen: boolean
  setPresenceSheetOpen: (v: boolean) => void
  queuedPulseCount: number
  setQueuedPulseCount: (v: number) => void

  // Derived
  moderatedPulses: Pulse[]
  sortedVenues: Venue[]
  visibleVenues: Venue[]
  favoriteVenues: Venue[]
  followedVenues: Venue[]
  unreadNotificationCount: number
  catalogReady: boolean
  isFavorite: (venueId: string) => boolean
  isFollowed: (venueId: string) => boolean
  getPulsesWithUsers: () => PulseWithUser[]
  pulsesWithUsers: PulseWithUser[]
  /** Resolve a pulse author's profile (Supabase batch cache + demo + placeholder). */
  resolvePulseUser: (userId: string) => User
}

const AppStateContext = createContext<AppState | null>(null)

export function useAppState(): AppState {
  const ctx = useContext(AppStateContext)
  if (!ctx) throw new Error('useAppState must be used within AppStateProvider')
  return ctx
}

export function getInitialCatalogState(initialVenues: Venue[]) {
  return {
    venues: hasSupabaseConfig ? undefined : initialVenues,
    pulses: hasSupabaseConfig ? undefined : [],
  }
}

export function getCurrentUserFromProfile(profile: User | null): User | undefined {
  return profile ?? undefined
}

/** Local browse identity so guests can reach map + venues without a session. */
export const GUEST_BROWSE_USER_ID = 'guest-browse'

export function createGuestBrowseUser(): User {
  return {
    id: GUEST_BROWSE_USER_ID,
    username: 'guest',
    friends: [],
    favoriteVenues: [],
    followedVenues: [],
    createdAt: '1970-01-01T00:00:00.000Z',
  }
}

export function resolveAppUser(profile: User | null | undefined): User {
  return profile ?? createGuestBrowseUser()
}

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [hasCompletedOnboarding, setHasCompletedOnboarding] = useLocalPreference<boolean>('hasCompletedOnboarding', false)
  const [selectedMarketKeyRaw, setSelectedMarketKey] = useLocalPreference<string>('selectedMarketKey', 'seattle')
  const selectedMarketKey = selectedMarketKeyRaw ?? 'seattle'
  const [activeTab, setActiveTab] = useState<TabId>('trending')
  const [selectedVenue, setSelectedVenue] = useState<Venue | null>(null)
  const [presenceSheetOpen, setPresenceSheetOpen] = useState(false)
  const [subPage, setSubPage] = useState<SubPage>(null)
  const [storyViewerOpen, setStoryViewerOpen] = useState(false)
  const [storyViewerStories, setStoryViewerStories] = useState<PulseStory[]>([])
  const [createDialogOpen, setCreateDialogOpen] = useState(false)
  const [venueForPulse, setVenueForPulse] = useState<Venue | null>(null)

  const [showAdminDashboard, setShowAdminDashboard] = useState(false)
  const [trendingSubTab, setTrendingSubTab] = useState<'trending' | 'my-spots'>('trending')
  const [integrationVenue, setIntegrationVenue] = useState<Venue | null>(null)
  const [simulatedLocation, setSimulatedLocation] = useState<{ lat: number; lng: number } | null>(null)
  const [locationPermissionDenied, setLocationPermissionDenied] = useState(false)
  const [queuedPulseCount, setQueuedPulseCount] = useState(0)

  const integrationsEnabled = isFeatureEnabled('integrations')
  const socialDashboardEnabled = isFeatureEnabled('socialDashboard')
  const { unitSystem } = useUnitPreference()
  const { settings: notificationSettings } = useNotificationSettings()
  const { location: realtimeLocation, error: locationError, isTracking } = useRealtimeLocation({
    enableHighAccuracy: true,
    distanceFilter: 0.001,
  })

  const { profile: supabaseProfile, session, isLoading: authLoading } = useSupabaseAuth()
  const queryClient = useQueryClient()
  const signedInUserId = session && supabaseProfile?.id ? supabaseProfile.id : null
  const prevSignedInUserIdRef = useRef<string | null>(null)

  const [currentUser, setCurrentUser] = useState<User | undefined>(() => createGuestBrowseUser())
  const hasTrackedVenueFallback = useRef(false)
  const pinnedVenueIds = useRef(new Set<string>())
  const pinWritableVenue = useCallback((venue: Venue) => {
    pinnedVenueIds.current.add(venue.id)
    setVenues((current) => {
      const list = current ?? []
      if (list.some((row) => row.id === venue.id)) return list
      return [...list, venue]
    })
  }, [])

  // Bridge Supabase Profile -> Local State. Guests keep a browse identity
  // so the map shell is not stuck on the loading gate without a session.
  useEffect(() => {
    setCurrentUser(resolveAppUser(supabaseProfile))
  }, [supabaseProfile])

  useEffect(() => {
    const userId = supabaseProfile?.id
    if (!USE_SUPABASE_BACKEND || !session || !userId) return
    let cancelled = false
    void VenueFollowData.listMyVenueFollows(userId).then((ids) => {
      if (cancelled) return
      setCurrentUser((current) => current ? { ...current, followedVenues: ids } : current)
    })
    void FollowData.listFollowedUsers(userId).then((ids) => {
      if (cancelled) return
      setCurrentUser((current) => current ? { ...current, friends: ids } : current)
    }).catch(() => undefined)
    void PulseData.listMyPulseReports().then((rows) => {
      if (cancelled) return
      setContentReports((current) => mergeInboxReports(
        mapPulseReportsToContentReports(rows),
        current,
      ))
    }).catch(() => undefined)
    void import('@/lib/data').then(({ UserBlockData }) => (
      UserBlockData.listMyBlocks().then((rows) => {
        if (!cancelled) setUserBlocks(rows)
      }).catch(() => undefined)
    ))
    return () => {
      cancelled = true
    }
  }, [session, supabaseProfile?.id])

  const launchedCitiesRaw = import.meta.env.VITE_LAUNCHED_CITIES ?? ''
  const launchedMarkets = useMemo(
    () => parseLaunchedCities(launchedCitiesRaw),
    [launchedCitiesRaw],
  )
  const coastCities = useMemo(
    () => listSelectableCoastCities(launchedMarkets),
    [launchedMarkets],
  )
  const coastCity = useMemo(
    () => resolveSelectedCoastCity(selectedMarketKey, coastCities),
    [coastCities, selectedMarketKey],
  )

  useEffect(() => {
    if (selectedMarketKey !== coastCity.key) setSelectedMarketKey(coastCity.key)
  }, [coastCity.key, selectedMarketKey, setSelectedMarketKey])

  const [pulses, setPulses] = useState<Pulse[] | undefined>(hasSupabaseConfig ? undefined : [])
  const [venues, setVenues] = useState<Venue[] | undefined>(hasSupabaseConfig ? undefined : undefined)
  const [notifications, setNotifications] = useState<Notification[]>([])
  const notificationsRef = useRef<Notification[]>(notifications)
  notificationsRef.current = notifications
  const [hashtags, setHashtags] = useState<Hashtag[]>([])
  const [stories, setStories] = useState<PulseStory[]>([])
  const [events, setEvents] = useState<VenueEvent[]>([])
  const [crews, setCrews] = useState<Crew[]>([])
  const [crewCheckIns, setCrewCheckIns] = useState<CrewCheckIn[]>([])
  const [playlists, setPlaylists] = useState<PulsePlaylist[]>([])
  const [promotions, setPromotions] = useState<PromotedVenue[]>([])
  const [contentReports, setContentReports] = useState<ContentReport[]>([])
  const [userBlocks, setUserBlocks] = useState<UserBlock[]>([])
  const [userMutes] = useState<UserMute[]>([])

  const handleRealtimeFollowChange = useCallback((change: FollowRealtimeChange) => {
    setCurrentUser((current) => {
      if (!current || current.id !== change.followerId) return current
      if (change.targetKind === 'user') {
        const friends = current.friends ?? []
        const has = friends.includes(change.targetId)
        if (change.removed && !has) return current
        if (!change.removed && has) return current
        return {
          ...current,
          friends: change.removed
            ? friends.filter((id) => id !== change.targetId)
            : [...friends, change.targetId],
        }
      }
      const followed = current.followedVenues ?? []
      const has = followed.includes(change.targetId)
      if (change.removed && !has) return current
      if (!change.removed && has) return current
      return {
        ...current,
        followedVenues: change.removed
          ? followed.filter((id) => id !== change.targetId)
          : [...followed, change.targetId],
      }
    })
  }, [])

  // ── Side-effects ─────────────────────────────────────────
  // Activate batched Supabase Realtime subscriptions (all 10 published tables)
  useRealtimeSubscription(hasSupabaseConfig, signedInUserId, {
    onFollowChange: handleRealtimeFollowChange,
  })

  const { data: serverNotifications } = useQuery({
    queryKey: notificationsQueryKey(signedInUserId ?? 'guest'),
    queryFn: () => NotificationData.listMyNotifications(),
    enabled: Boolean(USE_SUPABASE_BACKEND && session && signedInUserId),
    staleTime: 30_000,
  })

  useEffect(() => {
    const prevUserId = prevSignedInUserIdRef.current
    if (signedInUserId) {
      if (prevUserId && prevUserId !== signedInUserId) {
        setNotifications([])
        queryClient.removeQueries({ queryKey: notificationsQueryKey(prevUserId) })
      }
      prevSignedInUserIdRef.current = signedInUserId
      return
    }

    if (prevUserId || !authLoading) {
      setNotifications([])
      queryClient.removeQueries({ queryKey: ['notifications'] })
      prevSignedInUserIdRef.current = null
    }
  }, [authLoading, queryClient, signedInUserId])

  useEffect(() => {
    if (!signedInUserId || !Array.isArray(serverNotifications)) return
    setNotifications((current) => mergeServerNotifications(current, serverNotifications))
  }, [serverNotifications, signedInUserId])

  const markNotificationsRead = useCallback(async (ids: string[]) => {
    const uniqueIds = Array.from(new Set(ids)).filter(Boolean)
    if (uniqueIds.length === 0) return

    const currentRows = notificationsRef.current
    const unreadIds = uniqueIds.filter((id) => {
      const match = currentRows.find((row) => row.id === id)
      return match ? !match.read : false
    })
    if (unreadIds.length === 0) return

    const unreadSet = new Set(unreadIds)
    setNotifications((current) => current.map((row) => (unreadSet.has(row.id) ? { ...row, read: true } : row)))
    if (signedInUserId) {
      queryClient.setQueryData<Notification[]>(
        notificationsQueryKey(signedInUserId),
        (old) => old?.map((row) => (unreadSet.has(row.id) ? { ...row, read: true } : row)),
      )
    }

    const serverIds = unreadIds.filter(isServerNotificationId)
    if (!USE_SUPABASE_BACKEND || !session || !signedInUserId || serverIds.length === 0) {
      return
    }

    const results = await Promise.allSettled(
      serverIds.map((id) => NotificationData.markNotificationRead(id)),
    )
    const failedIds = serverIds.filter((_, index) => results[index]?.status === 'rejected')
    if (failedIds.length > 0) {
      const failedSet = new Set(failedIds)
      setNotifications((current) => current.map((row) => (failedSet.has(row.id) ? { ...row, read: false } : row)))
      queryClient.setQueryData<Notification[]>(
        notificationsQueryKey(signedInUserId),
        (old) => old?.map((row) => (failedSet.has(row.id) ? { ...row, read: false } : row)),
      )
      toast.error('Could not mark notification as read')
    }
  }, [queryClient, session, signedInUserId])

  const markAllNotificationsRead = useCallback(async () => {
    const previousUnreadIds = notificationsRef.current
      .filter((row) => !row.read)
      .map((row) => row.id)
    if (previousUnreadIds.length === 0) return

    setNotifications((current) => current.map((row) => (row.read ? row : { ...row, read: true })))
    if (signedInUserId) {
      queryClient.setQueryData<Notification[]>(
        notificationsQueryKey(signedInUserId),
        (old) => old?.map((row) => (row.read ? row : { ...row, read: true })),
      )
    }

    const previousUnreadServerIds = previousUnreadIds.filter(isServerNotificationId)
    if (!USE_SUPABASE_BACKEND || !session || !signedInUserId || previousUnreadServerIds.length === 0) {
      return
    }

    try {
      await NotificationData.markAllNotificationsRead()
    } catch {
      const rollbackSet = new Set(previousUnreadServerIds)
      setNotifications((current) => current.map((row) => (rollbackSet.has(row.id) ? { ...row, read: false } : row)))
      queryClient.setQueryData<Notification[]>(
        notificationsQueryKey(signedInUserId),
        (old) => old?.map((row) => (rollbackSet.has(row.id) ? { ...row, read: false } : row)),
      )
      toast.error('Could not mark notifications as read')
    }
  }, [queryClient, session, signedInUserId])

  const {
    data: cityCatalog,
    isFetched: hasFetchedCityCatalog,
  } = useQuery({
    queryKey: ['city-catalog', coastCity.key],
    queryFn: () => loadCityCatalog(coastCity.key),
    staleTime: 30_000,
    refetchInterval: 60_000,
  })

  useEffect(() => {
    if (!hashtags || hashtags.length === 0) setHashtags(initializeSeededHashtags())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { initHighContrast() }, [])

  const { data: serverEvents } = useQuery({
    queryKey: ['events'],
    queryFn: async () => {
      if (hasSupabaseConfig) {
        const rows = await listCatalogEvents()
        return catalogEventsToVenueEvents(rows)
      }
      return fetchEventsFromApi()
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
  })

  const { data: serverPulses } = useQuery({
    queryKey: ['pulses'],
    queryFn: fetchPulsesFromSupabase,
    enabled: hasSupabaseConfig,
    staleTime: 30_000,
    refetchInterval: 60_000,
  })

  // Hydrate local KV state from React Query
  useEffect(() => {
    if (Array.isArray(serverEvents)) setEvents(serverEvents)
  }, [serverEvents, setEvents])

  useEffect(() => {
    if (!hasFetchedCityCatalog || !cityCatalog || cityCatalog.key !== coastCity.key) return
    const next = filterVenuesByLaunchedMarkets(cityCatalog.venues, launchedMarkets)
    setVenues((current) => {
      const pinned = (current ?? []).filter((venue) => (
        pinnedVenueIds.current.has(venue.id) && !next.some((row) => row.id === venue.id)
      ))
      return pinned.length > 0 ? [...next, ...pinned] : next
    })
    if (cityCatalog.usedFallback && !hasTrackedVenueFallback.current) {
      hasTrackedVenueFallback.current = true
      trackEvent({
        type: 'venue_data_fallback',
        timestamp: Date.now(),
        source: 'supabase_empty',
        count: cityCatalog.venues.length,
      })
    }
  }, [cityCatalog, coastCity.key, hasFetchedCityCatalog, launchedMarkets, setVenues])

  useEffect(() => {
    if (Array.isArray(serverPulses)) setPulses(serverPulses)
  }, [serverPulses, setPulses])

  useEffect(() => {
    if (!selectedVenue || !venues) return
    const refreshedVenue = venues.find(venue => venue.id === selectedVenue.id)
    if (refreshedVenue && refreshedVenue !== selectedVenue) {
      setSelectedVenue(refreshedVenue)
    }
  }, [selectedVenue, venues])

  // Location
  const availableMarkets = useMemo<UsMarket[]>(() => coastCities.map((city) => ({
    key: city.key,
    name: city.name,
    city: city.city,
    state: city.state,
    lat: city.lat,
    lng: city.lng,
    venueCount: city.key === coastCity.key ? (venues?.length ?? 0) : 0,
  })), [coastCities, coastCity.key, venues])
  const selectedMarket = useMemo(
    () => getMarketByKey(availableMarkets, coastCity.key),
    [availableMarkets, coastCity.key],
  )

  // A city center is a browsing anchor, never proof that a person is there.
  const locationName = coastCity.name
  const userLocation = useMemo(
    () => realtimeLocation ? { lat: realtimeLocation.lat, lng: realtimeLocation.lng }
      : hasSupabaseConfig ? null : simulatedLocation,
    [realtimeLocation, simulatedLocation],
  )
  const realtimeLocationValue = useMemo(
    () => realtimeLocation ? { ...realtimeLocation, heading: realtimeLocation.heading ?? undefined } : null,
    [realtimeLocation]
  )
  useVenueSurgeTracker(venues || [], userLocation, notificationSettings?.trendingVenues ?? true, setNotifications)

  useEffect(() => {
    if (hasSupabaseConfig || realtimeLocation || simulatedLocation || locationPermissionDenied) return

    const timer = setTimeout(() => {
      if (realtimeLocation) return
      loadSimulatedLocation()
        .then((pos) => {
          setSimulatedLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude })
        })
        .catch((error) => {
          trackError(error instanceof Error ? error : String(error), 'simulated_location_bootstrap')
        })
    }, 2000)

    return () => clearTimeout(timer)
  }, [locationPermissionDenied, realtimeLocation, simulatedLocation])

  useEffect(() => {
    if (locationError) {
      if (locationError.includes('denied')) {
        setLocationPermissionDenied(true)
        toast.error('Location Access Needed', { description: 'Grant location permission to see venues near you', duration: 5000 })
      } else {
        toast.error('Location Error', { description: locationError, duration: 3000 })
      }
    }
  }, [locationError])

  // Analytics tracking for venue views
  useEffect(() => {
    if (selectedVenue) {
      const source = activeTab === 'map' ? 'map' : activeTab === 'discover' ? 'search' : activeTab === 'notifications' ? 'notification' : 'trending'
      trackEvent({ type: 'venue_view', timestamp: Date.now(), venueId: selectedVenue.id, source })
    }
  }, [selectedVenue, activeTab])

  // Score recalculation interval
  const pulsesByVenue = useMemo(() => {
    const byVenue = new Map<string, Pulse[]>()
    for (const pulse of pulses || []) {
      const venuePulses = byVenue.get(pulse.venueId)
      if (venuePulses) {
        venuePulses.push(pulse)
      } else {
        byVenue.set(pulse.venueId, [pulse])
      }
    }
    for (const venuePulses of byVenue.values()) {
      venuePulses.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    }
    return byVenue
  }, [pulses])

  const refreshVenueScores = useCallback(() => {
    const startedAt = performance.now()
    setVenues((current) => {
      if (!current) return []
      let didChange = false
      const next = current.map((venue) => {
        const venuePulses = pulsesByVenue.get(venue.id) || []
        const pulseScore = venuePulses.length > 0
          ? calculatePulseScore(venuePulses)
          : venue.pulseScore
        const velocity = venuePulses.length > 0
          ? calculateScoreVelocity(venue, venuePulses)
          : venue.scoreVelocity
        const lastPulse = venuePulses[0]
        const lastPulseAt = lastPulse?.createdAt
        const lastActivity = lastPulseAt ?? venue.lastActivity
        const nextPreTrending = venue.preTrending && (venue.verifiedCheckInCount ?? 0) >= TRENDING_THRESHOLDS.MIN_UNIQUE_USERS
          ? false
          : venue.preTrending
        const liveSummary = venue.liveSummary
        const liveCrowdScore = liveSummary?.crowdLevel
        const scoreWithLiveReports = liveCrowdScore && liveSummary?.lastReportAt
          ? Math.max(pulseScore, Math.round(pulseScore * 0.7 + liveCrowdScore * 0.3))
          : pulseScore

        if (
          venue.pulseScore === scoreWithLiveReports &&
          venue.scoreVelocity === velocity &&
          venue.lastPulseAt === lastPulseAt &&
          venue.lastActivity === lastActivity &&
          venue.preTrending === nextPreTrending
        ) {
          return venue
        }

        didChange = true
        return {
          ...venue,
          pulseScore: scoreWithLiveReports,
          scoreVelocity: velocity,
          lastPulseAt,
          lastActivity,
          preTrending: nextPreTrending,
        }
      })
      trackPerformance('venue_score_refresh_count', next.length, 'count')
      return didChange ? next : current
    })
    trackPerformance('venue_score_refresh_ms', Math.round(performance.now() - startedAt))
  }, [pulsesByVenue, setVenues])

  useEffect(() => {
    refreshVenueScores()
  }, [refreshVenueScores])

  useEffect(() => {
    const interval = setInterval(() => {
      refreshVenueScores()
    }, 5000)
    return () => clearInterval(interval)
  }, [refreshVenueScores])

  useEffect(() => {
    const interval = setInterval(() => {
      setHashtags((current) => { if (!current) return []; return applyHashtagDecay(current) })
    }, 15000)
    return () => clearInterval(interval)
  }, [setHashtags])

  // ── Derived values ───────────────────────────────────────
  const moderatedPulses = useMemo(
    () => filterModeratedPulses(pulses || [], currentUser?.id || '', userBlocks || [], userMutes || [], contentReports || []),
    [contentReports, currentUser?.id, pulses, userBlocks, userMutes]
  )

  const [pulseAuthorsById, setPulseAuthorsById] = useState<Record<string, User>>({})

  useEffect(() => {
    setPulseAuthorsById({})
  }, [currentUser?.id])

  const moderatedPulseAuthorIdsKey = useMemo(
    () => [...new Set(moderatedPulses.map(p => p.userId))].sort().join(','),
    [moderatedPulses],
  )

  useEffect(() => {
    if (!hasSupabaseEnv()) return
    const ids = moderatedPulseAuthorIdsKey.split(',').filter(Boolean)
    if (ids.length === 0) return

    let cancelled = false
    fetchProfilesByIds(supabase, ids)
      .then((profiles) => {
        if (cancelled || profiles.length === 0) return
        setPulseAuthorsById((prev) => {
          const next = { ...prev }
          for (const u of profiles) next[u.id] = u
          return next
        })
      })
      .catch((error) => {
        if (!cancelled) {
          trackError(error instanceof Error ? error : String(error), 'pulse_author_profiles_fetch')
        }
      })

    return () => {
      cancelled = true
    }
  }, [moderatedPulseAuthorIdsKey])

  const resolvePulseUser = useCallback(
    (userId: string): User => {
      if (currentUser && userId === currentUser.id) return currentUser
      const cached = pulseAuthorsById[userId]
      if (cached) return cached
      const demo = ALL_USERS.find(u => u.id === userId)
      if (demo) return demo
      return placeholderPulseAuthor(userId)
    },
    [currentUser, pulseAuthorsById],
  )
  const unreadNotificationCount = useMemo(
    () => unreadYouBadgeCount(notifications || []),
    [notifications]
  )

  const visibleVenues = useMemo(
    () => filterTonightCatalog(getVenuesForMarket(venues || [], selectedMarket)),
    [selectedMarket, venues]
  )

  const sortedVenues = useMemo(
    () => userLocation
      ? getVenuesByProximity(visibleVenues, userLocation.lat, userLocation.lng)
      : [...visibleVenues].sort((a, b) => b.pulseScore - a.pulseScore),
    [userLocation, visibleVenues]
  )

  const venueById = useMemo(
    () => new Map((venues || []).map(venue => [venue.id, venue] as const)),
    [venues]
  )
  const favoriteVenueIds = useMemo(
    () => new Set(currentUser?.favoriteVenues || []),
    [currentUser?.favoriteVenues]
  )
  const followedVenueIds = useMemo(
    () => new Set(currentUser?.followedVenues || []),
    [currentUser?.followedVenues]
  )

  const favoriteVenues = useMemo(
    () => (currentUser?.favoriteVenues || [])
      .map(id => venueById.get(id))
      .filter((v): v is Venue => v !== undefined),
    [currentUser?.favoriteVenues, venueById]
  )

  const followedVenues = useMemo(
    () => (currentUser?.followedVenues || [])
      .map(id => venueById.get(id))
      .filter((v): v is Venue => v !== undefined),
    [currentUser?.followedVenues, venueById]
  )

  const isFavorite = useCallback((venueId: string) => favoriteVenueIds.has(venueId), [favoriteVenueIds])
  const isFollowed = useCallback((venueId: string) => followedVenueIds.has(venueId), [followedVenueIds])

  const pulsesWithUsers = useMemo<PulseWithUser[]>(() => {
    if (!currentUser || !venues) return []
    return moderatedPulses
      .map((pulse) => {
        const venue = venueById.get(pulse.venueId)
        if (!venue) return null
        return {
          ...pulse,
          user: resolvePulseUser(pulse.userId),
          venue,
        }
      })
      .filter((p): p is PulseWithUser => p !== null)
  }, [currentUser, moderatedPulses, resolvePulseUser, venueById, venues])

  const getPulsesWithUsers = useCallback(() => pulsesWithUsers, [pulsesWithUsers])

  const value: AppState = useMemo(() => ({
    activeTab, setActiveTab,
    selectedVenue, setSelectedVenue,
    subPage, setSubPage,
    hasCompletedOnboarding, setHasCompletedOnboarding,
    venues, setVenues, pinWritableVenue,
    pulses, setPulses,
    notifications, setNotifications,
    markNotificationsRead, markAllNotificationsRead,
    hashtags, setHashtags,
    stories, setStories,
    events, setEvents,
    crews, setCrews,
    crewCheckIns, setCrewCheckIns,
    playlists, setPlaylists,
    promotions, setPromotions,
    contentReports, setContentReports,
    userBlocks, setUserBlocks, userMutes,
    currentUser, setCurrentUser,
    userLocation, locationName, locationError: locationError ?? undefined, isTracking,
    realtimeLocation: realtimeLocationValue, locationPermissionDenied, setLocationPermissionDenied,
    simulatedLocation, setSimulatedLocation,
    selectedMarketKey, setSelectedMarketKey,
    selectedMarket, availableMarkets, coastCities,
    unitSystem, notificationSettings,
    integrationsEnabled, socialDashboardEnabled,
    createDialogOpen, setCreateDialogOpen,
    venueForPulse, setVenueForPulse,
    showAdminDashboard, setShowAdminDashboard,
    trendingSubTab, setTrendingSubTab,
    storyViewerOpen, setStoryViewerOpen,
    storyViewerStories, setStoryViewerStories,
    integrationVenue, setIntegrationVenue,
    presenceSheetOpen, setPresenceSheetOpen,
    queuedPulseCount, setQueuedPulseCount,
    moderatedPulses, sortedVenues, visibleVenues, favoriteVenues, followedVenues,
    unreadNotificationCount, catalogReady: Boolean(hasFetchedCityCatalog && cityCatalog?.key === coastCity.key), isFavorite, isFollowed, getPulsesWithUsers, pulsesWithUsers,
    resolvePulseUser,
  }), [
    activeTab,
    selectedVenue,
    subPage,
    hasCompletedOnboarding,
    setHasCompletedOnboarding,
    venues,
    pinWritableVenue,
    pulses,
    notifications,
    markNotificationsRead,
    markAllNotificationsRead,
    hashtags,
    stories,
    events,
    crews,
    crewCheckIns,
    playlists,
    promotions,
    contentReports,
    userBlocks,
    setUserBlocks,
    userMutes,
    currentUser,
    userLocation,
    locationName,
    locationError,
    isTracking,
    realtimeLocationValue,
    locationPermissionDenied,
    simulatedLocation,
    selectedMarketKey,
    setSelectedMarketKey,
    selectedMarket,
    availableMarkets,
    coastCities,
    unitSystem,
    notificationSettings,
    integrationsEnabled,
    socialDashboardEnabled,
    createDialogOpen,
    venueForPulse,
    showAdminDashboard,
    trendingSubTab,
    storyViewerOpen,
    storyViewerStories,
    integrationVenue,
    presenceSheetOpen,
    queuedPulseCount,
    moderatedPulses,
    sortedVenues,
    visibleVenues,
    favoriteVenues,
    followedVenues,
    unreadNotificationCount,
    hasFetchedCityCatalog,
    cityCatalog,
    coastCity.key,
    isFavorite,
    isFollowed,
    getPulsesWithUsers,
    pulsesWithUsers,
    resolvePulseUser,
  ])

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>
}
