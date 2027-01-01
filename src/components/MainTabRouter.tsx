import { lazy, Suspense, useCallback, useEffect, useMemo, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAppState } from '@/hooks/use-app-state'
import { useAppHandlers } from '@/hooks/use-app-handlers'
import { motion, AnimatePresence } from 'framer-motion'
import { toast } from 'sonner'
import type { Venue } from '@/lib/types'
import { useRouteNavigation } from '@/hooks/use-route-navigation'
import { MapHomeSkeleton } from './MapHomeSkeleton'
import { prefersReducedMotion } from '@/lib/accessibility'
import { muteLaunchQuiet } from '@/lib/launch-quiet-mute'
import { useSupabaseAuth } from '@/hooks/use-supabase-auth'
import { useOperatorAccess } from '@/hooks/use-operator-access'
import {
  findImHereVenue,
  parseHereVenueId,
  resolveImHereAction,
  resolveImHereOpen,
  wantsImHereCreate,
} from '@/lib/im-here'
import { funnelActor, trackFunnel } from '@/lib/funnel-events'
import { markNavigationStart } from '@/lib/cold-start'
const CityDiscovery = lazy(() => import('./CityDiscovery'))
const FriendsTab = lazy(() =>
  import('@/components/FriendsTab').then((m) => ({ default: m.FriendsTab })),
)
const ProfileTab = lazy(() => import('@/components/ProfileTab').then((m) => ({ default: m.ProfileTab })))
const DiscoverTab = lazy(() => import('@/components/DiscoverTab').then((m) => ({ default: m.DiscoverTab })))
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
  const { activeTab, navigateToSubPage } = useRouteNavigation()
  const tabMotion=tabMotionFor(prefersReducedMotion())
  const {
    selectedMarketKey,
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
    setSelectedVenue,
    socialDashboardEnabled,
    setShowAdminDashboard,
    setStoryViewerOpen,
    setStoryViewerStories,
    isFollowed,
    pulsesWithUsers,
    notifications,
    setNotifications,
  } = useAppState()
  const { handleReaction, handleToggleFollow, handleNotificationClick, handleAddFriend, handleToggleFriendFollow, handleCreatePulse } =
    useAppHandlers()
  const navigate = useNavigate()
  const location = useLocation()
  const { session, isPlaceholder } = useSupabaseAuth()
  const { canModerate, hasVerifiedVenueClaim } = useOperatorAccess({
    checkClaims: activeTab === 'profile',
  })
  const hereVenueId = parseHereVenueId(location.search)
  const handleVenueClick = useCallback(
    (venue: Venue) => {
      setSelectedVenue(venue)
      navigate(`/venue/${venue.id}`)
    },
    [navigate, setSelectedVenue],
  )

  const visibleVenueIds = useMemo(() => new Set(visibleVenues.map((venue) => venue.id)), [visibleVenues])
  const visiblePulses = useMemo(
    () => moderatedPulses.filter((pulse) => visibleVenueIds.has(pulse.venueId)),
    [moderatedPulses, visibleVenueIds],
  )
  const visiblePulsesWithUsers = useMemo(
    () => pulsesWithUsers.filter((pulse) => visibleVenueIds.has(pulse.venueId)),
    [pulsesWithUsers, visibleVenueIds],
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
    const openCreate =
      action.openCreate || (wantsImHereCreate(location.search) && action.authRedirect === null)
    const already = openedHereRef.current
    const next = resolveImHereOpen({
      alreadyOpenedVenueId: already?.venueId ?? null,
      alreadyOpenedCreate: already?.created ?? false,
      venueId: hereVenueId,
      openCreate,
    })
    if (next.focus) {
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

  if (!venues || !currentUser) return <MapHomeSkeleton />

  return (
    <Suspense fallback={pageFallback}>
      <AnimatePresence mode="wait">
        {(activeTab === 'map' || activeTab === 'trending') && (
          <CityDiscovery key={selectedMarketKey} mapMode={activeTab === 'map'} />
        )}
        {activeTab === 'discover' && (
          <motion.div key="discover" {...tabMotion}>
            <DiscoverTab
              venues={visibleVenues}
              pulses={visiblePulses}
              pulsesWithUsers={visiblePulsesWithUsers}
              currentUser={currentUser}
              allUsers={visiblePulsesWithUsers.map((pulse) => pulse.user)}
              stories={stories || []}
              events={events || []}
              userLocation={userLocation}
              onVenueClick={handleVenueClick}
              onStoryClick={(storyList) => {
                setStoryViewerStories(storyList)
                setStoryViewerOpen(true)
              }}
              onAddFriend={handleAddFriend}
              onNavigate={(page) => navigateToSubPage(page)}
              isFollowed={isFollowed}
              onToggleFollow={handleToggleFollow}
            />
          </motion.div>
        )}

        {activeTab === 'notifications' && (
          <motion.div key="notifications" {...tabMotion}>
            <FriendsTab
              currentUser={currentUser}
              followedVenues={followedVenues}
              pulses={visiblePulses}
              pulsesWithUsers={visiblePulsesWithUsers}
              venues={visibleVenues}
              userLocation={userLocation}
              unitSystem={unitSystem}
              notifications={notifications}
              onNotificationsChange={setNotifications}
              onNotificationClick={handleNotificationClick}
              onVenueClick={handleVenueClick}
              onToggleFollow={handleToggleFollow}
              onReaction={handleReaction}
              onAddFriend={handleAddFriend}
              onToggleFriend={handleToggleFriendFollow}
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
                if (!socialDashboardEnabled) {
                  toast.error('Admin dashboard is currently unavailable')
                  return
                }
                setShowAdminDashboard(true)
              }}
              onOpenSettings={() => navigateToSubPage('settings')}
              onOpenOwnerDashboard={
                hasVerifiedVenueClaim
                  ? () => {
                      navigateToSubPage('owner-dashboard')
                    }
                  : undefined
              }
              onOpenModerationQueue={
                canModerate
                  ? () => navigateToSubPage('moderation')
                  : undefined
              }
            />
          </motion.div>
        )}
      </AnimatePresence>
    </Suspense>
  )
}
