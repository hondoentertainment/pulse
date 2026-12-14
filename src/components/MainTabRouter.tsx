import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAppState, ALL_USERS } from '@/hooks/use-app-state'
import { useAppHandlers } from '@/hooks/use-app-handlers'
import { motion, AnimatePresence } from 'framer-motion'
import { toast } from 'sonner'
import type { Venue } from '@/lib/types'
import type { EnergyFilter } from '@/components/MapFilters'
import { MapSearch } from '@/components/MapSearch'
import { MapEnergyPills } from '@/components/MapEnergyPills'
import { MapInventoryPills } from '@/components/MapInventoryPills'
import { CoastCitySwitcher } from '@/components/CoastCitySwitcher'
import { coastCityByKey, coastInventoryLabels } from '@/lib/coast-cities'
import { TonightHomeHeader } from '@/components/TonightHomeHeader'
import { LivePulseTimeline } from '@/components/LivePulseTimeline'
import { FirstOpenCoach } from '@/components/FirstOpenCoach'
import { InstallAffordance } from '@/components/InstallAffordance'
import { PushNotifyAffordance } from '@/components/PushNotifyAffordance'
import {
  isPushNotifyDismissed,
  readPushNotifyTrigger,
  shouldShowPushNotifyAffordance,
  clearPushNotifyTrigger,
} from '@/lib/push-notify-affordance'
import { readViteVapidPublicKey } from '@/lib/web-push-client'
import { WRITE_AUTH_COPY } from '@/lib/guest-discovery'
import { MapHomeSkeleton } from '@/components/MapHomeSkeleton'
import type { MapHomeSurface } from '@/lib/ux-chrome'
import { markNavigationStart, partitionColdStartCatalog, scheduleAllSeattleRelease } from '@/lib/cold-start'
import { prefersReducedMotion } from '@/lib/accessibility'
import { dismissFirstOpenCoach, shouldShowFirstOpenCoach } from '@/lib/first-open-coach'
import { shareVenueFromSurface } from '@/lib/sharing'
import { muteLaunchQuiet } from '@/lib/launch-quiet-mute'
import { getSurgingNearbyVenues, getVenueMapActivity } from '@/lib/map-live-reviews'
import { getEnergyLabel } from '@/lib/pulse-engine'
import { buildTrustGlance, compactTrustPinChips } from '@/lib/trust-glance'
import { MapVenueDock, resolveMapDockVenue } from '@/components/MapVenueDock'
import { evaluateLocalNightCoach } from '@/lib/local-night-coach'
import { listCatalogEvents } from '@/lib/data/events'
import type { CatalogEvent } from '@/lib/events-tonight'
import { DoorPinData, FollowData, PulseAgreeData, PulseReplyData, USE_SUPABASE_BACKEND } from '@/lib/data'
import { listLastNightRooms } from '@/lib/last-night'
import type { PulseReply } from '@/lib/pulse-thread'
import type { PulseAgree } from '@/lib/pulse-same'
import { lastNightAuthPath } from '@/lib/last-night'
import { buildAuthPath } from '@/lib/auth-return-intent'
import { venueComposePath } from '@/lib/auth-return-intent'
import { listRecentVenues, readRecentVenueIds } from '@/lib/recent-venues'
import {
  findImHereVenue,
  inventoryLayerForImHere,
  parseHereVenueId,
  resolveImHereAction,
  resolveImHereOpen,
  retainFocusedVenue,
  wantsImHereCreate,
} from '@/lib/im-here'
import { funnelActor, trackFunnel } from '@/lib/funnel-events'
import type { MapInventoryLayer } from '@/lib/map-filters'
import { useSupabaseAuth } from '@/hooks/use-supabase-auth'
import { cn } from '@/lib/utils'
import { getMarketByKey, getMarketBrowseLocation } from '@/lib/us-markets'

const InteractiveMap = lazy(() => import('@/components/InteractiveMap').then(m => ({ default: m.InteractiveMap })))
const NotificationFeed = lazy(() => import('@/components/NotificationFeed').then(m => ({ default: m.NotificationFeed })))
const TrendingTab = lazy(() => import('@/components/TrendingTab').then(m => ({ default: m.TrendingTab })))
const ProfileTab = lazy(() => import('@/components/ProfileTab').then(m => ({ default: m.ProfileTab })))
const DiscoverTab = lazy(() => import('@/components/DiscoverTab').then(m => ({ default: m.DiscoverTab })))
const SurgingNearbyList = lazy(() => import('@/components/SurgingNearbyList').then(m => ({ default: m.SurgingNearbyList })))

const pageFallback = <MapHomeSkeleton />

function tabMotionFor(reduced: boolean) {
  if (reduced) {
    return {
      initial: false as const,
      animate: { opacity: 1 },
      exit: { opacity: 1 },
      transition: { duration: 0 },
    }
  }
  return {
    initial: { opacity: 0, y: 20 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, y: -20 },
    transition: { duration: 0.2 },
  }
}

export function MainTabRouter() {
  const state = useAppState()
  const handlers = useAppHandlers()
  const {
    activeTab,
    selectedMarketKey,
    setSelectedMarketKey,
    coastCities,
    availableMarkets,
    venues,
    visibleVenues,
    moderatedPulses,
    currentUser,
    stories,
    events,
    favoriteVenues,
    followedVenues,
    userLocation,
    unitSystem,
    trendingSubTab,
    setTrendingSubTab,
    setSelectedVenue,
    setSubPage,
    realtimeLocation,
    isTracking,
    promotions,
    socialDashboardEnabled,
    setShowAdminDashboard,
    setStoryViewerOpen,
    setStoryViewerStories,
    isFavorite,
    isFollowed,
    pulsesWithUsers,
    notifications,
    setNotifications,
  } = state

  const browseLocation = useMemo(
    () => getMarketBrowseLocation(getMarketByKey(availableMarkets, selectedMarketKey), userLocation),
    [availableMarkets, selectedMarketKey, userLocation],
  )

  const {
    handleReaction,
    handleToggleFavorite,
    handleToggleFollow,
    handleNotificationClick,
    handleAddFriend,
    handlePulseReport,
    handlePromotionImpression,
    handlePromotionClick,
    handleCreatePulse,
    handleHidePulse,
    handlePinMyNight,
    handlePulseReply,
    handleSameAgree,
    handleBlockUser,
  } = handlers

  // Card taps set selectedVenue (for state consumers) and route to the venue
  // detail page. AppRoutes renders VenuePage only via the /venue/:id route, so
  // navigation — not just state — is what opens the page.
  const navigate = useNavigate()
  const location = useLocation()
  const { session, isPlaceholder } = useSupabaseAuth()
  const signedIn = Boolean(session) && !isPlaceholder
  const [showPushNotify, setShowPushNotify] = useState(false)
  const [catalogEvents, setCatalogEvents] = useState<CatalogEvent[]>([])
  const [pinnedVenueIds, setPinnedVenueIds] = useState<string[]>([])
  const [recentVenueIds, setRecentVenueIds] = useState<string[]>(() => readRecentVenueIds())
  const [tonightReplies, setTonightReplies] = useState<PulseReply[]>([])
  const [tonightAgrees, setTonightAgrees] = useState<PulseAgree[]>([])
  const [lastNightPresence, setLastNightPresence] = useState<{ venueId: string; userId: string; checkedInAt: string }[]>([])

  useEffect(() => {
    setShowPushNotify(shouldShowPushNotifyAffordance({
      signedIn,
      vapidPublicKey: readViteVapidPublicKey(),
      dismissed: isPushNotifyDismissed(),
      trigger: readPushNotifyTrigger(),
    }))
  }, [followedVenues, signedIn])

  useEffect(() => {
    if (!USE_SUPABASE_BACKEND) return
    void listCatalogEvents().then(setCatalogEvents).catch(() => setCatalogEvents([]))
    if (signedIn && currentUser?.id) {
      void FollowData.listPinnedVenues(currentUser.id).then(setPinnedVenueIds).catch(() => setPinnedVenueIds([]))
      const since = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString()
      void DoorPinData.listMyPresenceLastNight(currentUser.id, since)
        .then(setLastNightPresence)
        .catch(() => setLastNightPresence([]))
    }
    const pulseIds = moderatedPulses.slice(0, 40).map((pulse) => pulse.id)
    void PulseAgreeData.listAgreesForPulses(pulseIds).then(setTonightAgrees).catch(() => setTonightAgrees([]))
    const venueIds = [...new Set(visibleVenues.slice(0, 12).map((venue) => venue.id))]
    void Promise.all(venueIds.map((id) => PulseReplyData.listRepliesForVenue(id)))
      .then((rows) => setTonightReplies(rows.flat()))
      .catch(() => setTonightReplies([]))
  }, [currentUser?.id, moderatedPulses, signedIn, visibleVenues])

  useEffect(() => {
    if (!signedIn) return
    const note = evaluateLocalNightCoach({
      venues: venues ?? [],
      pulses: moderatedPulses,
      followedVenueIds: followedVenues.map((venue) => venue.id),
    })
    if (!note) return
    toast.message(note.title, { description: note.body })
  }, [followedVenues, moderatedPulses, signedIn, venues])
  useEffect(() => {
    setRecentVenueIds(readRecentVenueIds())
  }, [location.pathname])

  const lastNight = useMemo(
    () => signedIn && currentUser
      ? listLastNightRooms({
        venues: venues ?? [],
        pulses: moderatedPulses,
        userId: currentUser.id,
        pinnedVenueIds,
        presence: lastNightPresence,
      })
      : [],
    [currentUser, lastNightPresence, moderatedPulses, pinnedVenueIds, signedIn, venues],
  )

  const recentVenues = useMemo(
    () => listRecentVenues(venues ?? [], recentVenueIds),
    [recentVenueIds, venues],
  )

  const hereVenueId = parseHereVenueId(location.search)
  const [releasedForCity, setReleasedForCity] = useState<string | null>(null)
  const allSeattleReady = releasedForCity === selectedMarketKey
  const tabMotion = tabMotionFor(prefersReducedMotion())
  const mapVenues = useMemo(() => {
    const focused = retainFocusedVenue(visibleVenues, venues, hereVenueId)
    if (allSeattleReady) return focused
    return retainFocusedVenue(partitionColdStartCatalog(focused).launch, venues, hereVenueId)
  }, [allSeattleReady, hereVenueId, venues, visibleVenues])
  const tonightVenues = useMemo(
    () => (allSeattleReady ? visibleVenues : partitionColdStartCatalog(visibleVenues).launch),
    [allSeattleReady, visibleVenues],
  )
  const handleVenueClick = useCallback(
    (venue: Venue) => {
      setSelectedVenue(venue)
      navigate(`/venue/${venue.id}`)
    },
    [navigate, setSelectedVenue],
  )

  const visibleVenueIds = useMemo(
    () => new Set(visibleVenues.map(venue => venue.id)),
    [visibleVenues]
  )
  const visiblePulses = useMemo(
    () => moderatedPulses.filter(pulse => visibleVenueIds.has(pulse.venueId)),
    [moderatedPulses, visibleVenueIds]
  )
  const visiblePulsesWithUsers = useMemo(
    () => pulsesWithUsers.filter(pulse => visibleVenueIds.has(pulse.venueId)),
    [pulsesWithUsers, visibleVenueIds]
  )

  const [mapEnergyLevels, setMapEnergyLevels] = useState<EnergyFilter[]>([])
  const [mapNearMe, setMapNearMe] = useState(false)
  const [inventoryLayer, setInventoryLayer] = useState<MapInventoryLayer>('curated')
  const [focusedMapVenueId, setFocusedMapVenueId] = useState<string | null>(null)
  useEffect(() => {
    setInventoryLayer('curated')
    setMapNearMe(false)
    setMapEnergyLevels([])
    setFocusedMapVenueId(null)
  }, [selectedMarketKey])
  const [showFirstOpenCoach, setShowFirstOpenCoach] = useState(() => shouldShowFirstOpenCoach())
  const surgingReady = releasedForCity === selectedMarketKey
  const [mapSurface, setMapSurface] = useState<MapHomeSurface>('map')
  const mapFloatVenue = useMemo(() => {
    if (hereVenueId) {
      const focused = mapVenues.find((venue) => venue.id === hereVenueId)
      if (focused) return focused
    }
    const surging = getSurgingNearbyVenues(visibleVenues, visiblePulses, {
      userLocation,
      limit: 1,
    })
    if (surging[0]) return surging[0]
    return [...visibleVenues].sort((a, b) => b.pulseScore - a.pulseScore)[0] ?? null
  }, [hereVenueId, mapVenues, userLocation, visiblePulses, visibleVenues])
  const dockVenue = useMemo(
    () => resolveMapDockVenue(focusedMapVenueId, venues ?? visibleVenues, mapFloatVenue),
    [focusedMapVenueId, mapFloatVenue, venues, visibleVenues],
  )
  const dockActivity = useMemo(
    () => (dockVenue ? getVenueMapActivity(dockVenue, visiblePulses) : null),
    [dockVenue, visiblePulses],
  )

  useEffect(() => {
    markNavigationStart()
  }, [])

  useEffect(() => {
    if (activeTab !== 'map') return
    const { guest } = funnelActor({ hasSession: Boolean(session), isPlaceholder })
    trackFunnel('guest_map_view', { guest })
  }, [activeTab, isPlaceholder, session])

  const openedHereRef = useRef<{ venueId: string; created: boolean } | null>(null)
  useEffect(() => {
    if (!hereVenueId) return
    if (!venues?.length) return
    const venue = findImHereVenue(venues, hereVenueId)
    if (!venue) return
    const action = resolveImHereAction({
      venueId: hereVenueId,
      isPlaceholder,
      hasSession: Boolean(session),
    })
    const openCreate = action.openCreate || (
      wantsImHereCreate(location.search) && action.authRedirect === null
    )
    const already = openedHereRef.current
    const next = resolveImHereOpen({
      alreadyOpenedVenueId: already?.venueId ?? null,
      alreadyOpenedCreate: already?.created ?? false,
      venueId: hereVenueId,
      openCreate,
    })
    if (next.focus) {
      setInventoryLayer((current) => inventoryLayerForImHere(venue, current))
      setSelectedVenue(venue)
    }
    if (next.create) handleCreatePulse(hereVenueId)
    if (next.focus || next.create) {
      openedHereRef.current = {
        venueId: hereVenueId,
        created: Boolean(already?.created || next.create),
      }
    }
  }, [handleCreatePulse, hereVenueId, isPlaceholder, location.search, session, setSelectedVenue, venues])

  useEffect(() => {
    const cityKey = new URLSearchParams(location.search).get('muteQuiet')
    if (!cityKey) return
    void muteLaunchQuiet(cityKey).then((result) => {
      if (result.ok && result.message) toast.success(result.message)
      else if (result.message) toast.error(result.message)
    })
  }, [location.search])

  useEffect(() => scheduleAllSeattleRelease(() => {
    setReleasedForCity(selectedMarketKey)
  }), [selectedMarketKey])

  const handleMapPinClick = useCallback((venue: Venue) => {
    handleCreatePulse(venue.id)
  }, [handleCreatePulse])
  const handleFocusedVenue = useCallback((venue: Venue | null) => {
    if (venue) setFocusedMapVenueId(venue.id)
  }, [])

  const handleBeFirstPulse = useCallback((venue: Venue) => {
    handleCreatePulse(venue.id)
  }, [handleCreatePulse])

  const handleShareVenue = useCallback((venue: Venue) => {
    void shareVenueFromSurface(venue).then((result) => {
      if (result === 'copied') toast.success('Link copied')
    })
  }, [])

  if (!venues || !currentUser) return <MapHomeSkeleton />

  return (
    <Suspense fallback={pageFallback}>
      <AnimatePresence mode="wait">
        {activeTab === 'trending' && (
          <motion.div key="trending" {...tabMotion}>
            <TrendingTab
              venues={visibleVenues}
              pulses={visiblePulses}
              pulsesWithUsers={pulsesWithUsers}
              favoriteVenues={favoriteVenues}
              followedVenues={followedVenues}
              userLocation={userLocation}
              unitSystem={unitSystem}
              currentUser={currentUser}
              allUsers={ALL_USERS}
              trendingSubTab={trendingSubTab}
              onSubTabChange={setTrendingSubTab}
              onVenueClick={handleVenueClick}
              onToggleFavorite={handleToggleFavorite}
              onToggleFollow={handleToggleFollow}
              onReaction={handleReaction}
              onReportPulse={handlePulseReport}
              isFavorite={isFavorite}
              isFollowed={isFollowed}
              promotions={promotions || []}
              onPromotionImpression={handlePromotionImpression}
              onPromotionClick={handlePromotionClick}
            />
          </motion.div>
        )}

        {activeTab === 'discover' && (
          <motion.div key="discover" {...tabMotion}>
            <DiscoverTab
              venues={visibleVenues}
              pulses={visiblePulses}
              pulsesWithUsers={visiblePulsesWithUsers}
              currentUser={currentUser}
              allUsers={ALL_USERS}
              stories={stories || []}
              events={events || []}
              userLocation={userLocation}
              onVenueClick={handleVenueClick}
              onStoryClick={(storyList) => { setStoryViewerStories(storyList); setStoryViewerOpen(true) }}
              onAddFriend={handleAddFriend}
              onNavigate={(page) => setSubPage(page)}
              isFollowed={isFollowed}
              onToggleFollow={handleToggleFollow}
            />
          </motion.div>
        )}

        {activeTab === 'map' && (
          <>
          <motion.div
            key="map"
            {...tabMotion}
            className={cn(
              'mx-auto max-w-2xl px-4',
              mapSurface === 'map'
                ? 'flex flex-col gap-2 pb-[calc(8.5rem+env(safe-area-inset-bottom,0px))] pt-3'
                : 'space-y-3 pb-[calc(5rem+env(safe-area-inset-bottom,0px))] pt-6',
            )}
          >
            <CoastCitySwitcher
              value={selectedMarketKey}
              cities={coastCities}
              onChange={setSelectedMarketKey}
            />
            {visibleVenues.length === 0 && (
              <p role="status" className="py-3 text-sm text-muted-foreground">
                No venue listings available here yet. Choose another city or check back later.
              </p>
            )}
            {visibleVenues.length > 0 && <>
            <TonightHomeHeader
              venues={tonightVenues}
              pulses={visiblePulses}
              userLocation={browseLocation}
              savedVenueIds={favoriteVenues.map((venue) => venue.id)}
              followedVenueIds={followedVenues.map((venue) => venue.id)}
              pinnedVenueIds={pinnedVenueIds}
              followedUserIds={currentUser.friends ?? []}
              catalogEvents={catalogEvents}
              recentVenues={recentVenues}
              signedIn={signedIn}
              locationDenied={!userLocation}
              onVenueClick={handleVenueClick}
              onToggleFollow={handleToggleFollow}
              onShareVenue={handleShareVenue}
              onHidePulse={handleHidePulse}
              onPinMyNight={handlePinMyNight}
              onBeFirstPulse={(venue) => {
                if (!signedIn) {
                  navigate(buildAuthPath(venueComposePath(venue.id)))
                  return
                }
                handleCreatePulse(venue.id)
              }}
              onFollowAuth={() => {
                toast.error(WRITE_AUTH_COPY.follow.title, { description: WRITE_AUTH_COPY.follow.description })
                navigate(buildAuthPath(`${location.pathname}${location.search}`))
              }}
              surface={mapSurface}
              onSurfaceChange={setMapSurface}
              viewerId={currentUser.id}
              replies={tonightReplies}
              agrees={tonightAgrees}
              lastNightRooms={lastNight}
              onLastNightAuth={() => navigate(lastNightAuthPath())}
              onPulseReply={handlePulseReply}
              onSameAgree={handleSameAgree}
              onBlockUser={handleBlockUser}
            />
            {mapSurface === 'live' && (
              <LivePulseTimeline
                pulses={visiblePulsesWithUsers}
                venues={visibleVenues}
                onVenueClick={handleVenueClick}
                onBeFirstPulse={handleBeFirstPulse}
                onShareVenue={handleShareVenue}
              />
            )}
            {mapSurface === 'map' && (
              <>
                <div className="flex shrink-0 flex-col gap-2">
                <MapSearch
                  venues={visibleVenues}
                  onVenueSelect={handleVenueClick}
                  userLocation={browseLocation}
                  compact
                />
                <MapInventoryPills
                  seattle={selectedMarketKey === 'seattle'}
                  curatedLabel={coastInventoryLabels(coastCityByKey(selectedMarketKey)?.city).curated}
                  allLabel={coastInventoryLabels(coastCityByKey(selectedMarketKey)?.city).all}
                  inventoryLayer={inventoryLayer}
                  nearMeActive={mapNearMe}
                  onInventoryLayerChange={setInventoryLayer}
                  onToggleNearMe={() => setMapNearMe((current) => !current)}
                />
                <MapEnergyPills
                  energyLevels={mapEnergyLevels}
                  nearMeActive={mapNearMe}
                  onToggleEnergy={(level) => {
                    setMapEnergyLevels((current) => (
                      current.includes(level)
                        ? current.filter((item) => item !== level)
                        : [...current, level]
                    ))
                  }}
                  onToggleNearMe={() => setMapNearMe((current) => !current)}
                />
                </div>
                <div className="relative h-[min(30vh,260px)] min-h-[200px] shrink-0 md:h-[min(32vh,280px)] md:min-h-[220px]" role="region" aria-labelledby="tonight-home-heading">
                  <div className="absolute inset-0 overflow-hidden rounded-[20px] bg-[#080a0f]">
                  <InteractiveMap
                    key={selectedMarketKey}
                    venues={mapVenues}
                    userLocation={browseLocation}
                    onVenueClick={handleMapPinClick}
                    onOpenVenue={handleVenueClick}
                    onFocusedVenueChange={handleFocusedVenue}
                    onShareVenue={handleShareVenue}
                    isTracking={isTracking}
                    locationAccuracy={realtimeLocation?.accuracy}
                    locationHeading={realtimeLocation?.heading}
                    pulses={visiblePulses}
                    chrome="heatmap"
                    energyLevels={mapEnergyLevels}
                    onEnergyLevelsChange={setMapEnergyLevels}
                    nearMe={mapNearMe}
                    onNearMeChange={setMapNearMe}
                    inventoryLayer={inventoryLayer}
                    onInventoryLayerChange={setInventoryLayer}
                    focusVenueId={hereVenueId}
                  />
                  </div>
                </div>
                {dockVenue && dockActivity && (
                  <MapVenueDock
                    venue={dockVenue}
                    energyLabel={getEnergyLabel(dockActivity.heatScore)}
                    chips={compactTrustPinChips(buildTrustGlance(dockVenue, visiblePulses, Date.now(), dockActivity).chips)}
                    onView={() => handleVenueClick(dockVenue)}
                    onImHere={() => handleMapPinClick(dockVenue)}
                  />
                )}
                {surgingReady && (
                  <div className="max-md:pr-16">
                    <SurgingNearbyList
                      venues={visibleVenues}
                      pulses={visiblePulses}
                      userLocation={userLocation}
                      unitSystem={unitSystem}
                      onVenueClick={handleVenueClick}
                      onBeFirstPulse={handleBeFirstPulse}
                      onShareVenue={handleShareVenue}
                    />
                  </div>
                )}
                <div className="flex shrink-0 flex-col gap-2">
                {showFirstOpenCoach && (
                  <FirstOpenCoach
                    onDismiss={() => {
                      dismissFirstOpenCoach()
                      setShowFirstOpenCoach(false)
                    }}
                  />
                )}
                <InstallAffordance
                  onInstalled={() => {
                    if (signedIn) setShowPushNotify(true)
                  }}
                />
                {showPushNotify && signedIn && (
                  <PushNotifyAffordance
                    userLocation={userLocation}
                    onDone={() => {
                      clearPushNotifyTrigger()
                      setShowPushNotify(false)
                    }}
                  />
                )}
                </div>
                {!surgingReady && (
                  <div className="h-16 shrink-0 animate-pulse rounded-lg bg-muted" aria-hidden />
                )}
              </>
            )}
            </>}
          </motion.div>
          </>
        )}

        {activeTab === 'notifications' && (
          <motion.div key="notifications" {...tabMotion}>
            <NotificationFeed
              currentUser={currentUser}
              pulses={visiblePulses}
              venues={visibleVenues}
              notifications={notifications}
              onNotificationsChange={setNotifications}
              onNotificationClick={handleNotificationClick}
            />
          </motion.div>
        )}

        {activeTab === 'profile' && (
          <motion.div key="profile" {...tabMotion}>
            <ProfileTab
              currentUser={currentUser}
              pulses={moderatedPulses}
              pulsesWithUsers={pulsesWithUsers}
              favoriteVenues={favoriteVenues}
              onVenueClick={handleVenueClick}
              onReaction={handleReaction}
              onOpenSocialPulseDashboard={() => {
                if (!socialDashboardEnabled) { toast.error('Admin dashboard is currently unavailable'); return }
                setShowAdminDashboard(true)
              }}
              onOpenSettings={() => setSubPage('settings')}
              onOpenOwnerDashboard={() => {
                setSubPage('owner-dashboard')
              }}
              onOpenModerationQueue={() => setSubPage('moderation')}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </Suspense>
  )
}
