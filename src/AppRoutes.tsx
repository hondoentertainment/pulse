import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { Toaster } from 'sonner'
import { AnimatePresence } from 'framer-motion'

import { useAppState } from '@/hooks/use-app-state'
import {
  useRouteNavigation,
  deriveActiveTab,
  deriveSubPage,
  isTabPath,
} from '@/hooks/use-route-navigation'
import { useSupabaseAuth } from '@/hooks/use-supabase-auth'
import { useAppHandlers } from '@/hooks/use-app-handlers'
import { useCurrentTime } from '@/hooks/use-current-time'
import { useIosNativeRuntime } from '@/hooks/use-ios-native-runtime'
import { Platform } from '@/lib/platform'
import { coastCityByKey } from '@/lib/coast-cities'
import { BottomNav } from '@/components/BottomNav'
import { AppHeader } from '@/components/AppHeader'
import { MainTabRouter } from '@/components/MainTabRouter'
import { SubPageRouter } from '@/components/SubPageRouter'
import { VenueRoute } from '@/components/VenueRoute'
import { VenueInboxRoute } from '@/components/VenueInboxRoute'
import { PageSkeleton } from '@/components/PageSkeleton'
import { MapHomeSkeleton } from '@/components/MapHomeSkeleton'
import { OwnerWorkspace } from '@/components/OwnerWorkspace'
import { OfflineBanner } from '@/components/OfflineBanner'
import { ProtectedRoute } from '@/components/ProtectedRoute'
import type { OnboardingPreferences } from '@/components/OnboardingFlow'
import { AUTH_PATH, isVenueDeepLinkPath, shouldBlockDiscoveryForAuth, shouldBypassFirstRunOnboarding } from '@/lib/guest-discovery'
import { coastCityKeyForVenueId } from '@/lib/city-catalog'
import { consumeAuthReturnPath, readPersistedAuthNext } from '@/lib/auth-return-intent'
import { attributePendingReferralOnAuth } from '@/lib/referral-attribution'

// ── Lazy page imports ────────────────────────
// Each of these is a heavy, rarely-used surface; React.lazy() emits a separate
// chunk so the initial bundle stays small.
const OnboardingFlow = lazy(() =>
  import('@/components/OnboardingFlow').then((m) => ({ default: m.OnboardingFlow })),
)
const AuthGate = lazy(() =>
  import('@/components/AuthGate').then((m) => ({ default: m.AuthGate })),
)
const StoryViewer = lazy(() =>
  import('@/components/StoryViewer').then((m) => ({ default: m.StoryViewer })),
)
const SocialPulseDashboard = lazy(() =>
  import('@/components/SocialPulseDashboard').then((m) => ({ default: m.SocialPulseDashboard })),
)
const CreatePulseDialog = lazy(() =>
  import('@/components/CreatePulseDialog').then((m) => ({ default: m.CreatePulseDialog })),
)
const VenueMetadataRoute = lazy(() =>
  import('@/components/venue-admin/VenueMetadataRoute').then((m) => ({
    default: m.VenueMetadataRoute,
  })),
)
const OpsQueuePage = lazy(() =>
  import('@/components/OpsQueuePage').then((m) => ({ default: m.OpsQueuePage })),
)
const NeighborhoodPage = lazy(() =>
  import('@/components/NeighborhoodPage').then((m) => ({ default: m.NeighborhoodPage })),
)
const InviteRoute = lazy(() =>
  import('@/components/InviteRoute').then((m) => ({ default: m.InviteRoute })),
)
const PulseRoute = lazy(() =>
  import('@/components/PulseRoute').then((m) => ({ default: m.PulseRoute })),
)
const ShareTargetRoute = lazy(() =>
  import('@/components/ShareTargetRoute').then((m) => ({ default: m.ShareTargetRoute })),
)

/**
 * AppRoutes — the tab / sub-page / modal switcher.
 *
 * Extracted from the original monolithic `App.tsx`. Every heavy surface
 * (Onboarding, AuthGate, Dashboards, StoryViewer, CreatePulseDialog) is wrapped
 * in `React.lazy` + `<Suspense>` so the initial page paint doesn't need to
 * parse them.
 *
 * **Mounting:** `src/App.tsx` → `VenueApp` always mounts this router.
 *
 * **Guest browse:** map + venues are public after onboarding. AuthGate is
 * only the `/auth` route for write actions (Create Pulse, live reviews,
 * inbox, claims) — it must not replace the discovery shell.
 *
 * **URL ↔ state:** `MainTabRouter`/`SubPageRouter` render from `useAppState`
 * (`activeTab` / `subPage`). A `useEffect` below syncs app state from the
 * pathname so a direct load of `/discover`, `/events`, etc. renders the
 * right surface instead of the default tab or a blank `SubPageRouter`.
 */
export function AppRoutes() {
  const state = useAppState()
  const { activeTab, navigateToTab, location, navigate } = useRouteNavigation()
  const { session, isLoading: authLoading, isPlaceholder } = useSupabaseAuth()
  const currentTime = useCurrentTime()

  const {
    hasCompletedOnboarding, setHasCompletedOnboarding,
    venues, pulses, currentUser,
    showAdminDashboard, setShowAdminDashboard,
    socialDashboardEnabled,
    createDialogOpen, setCreateDialogOpen,
    venueForPulse,
    locationName, isTracking, realtimeLocation,
    locationPermissionDenied, queuedPulseCount,
    selectedMarketKey, setSelectedMarketKey,
    coastCities = [],
    unreadNotificationCount,
    setCurrentUser,
    storyViewerOpen, storyViewerStories,
    setStoryViewerOpen,
    setActiveTab, setSubPage,
  } = state
  const [pulseDialogReady, setPulseDialogReady] = useState(false)
  useEffect(() => {
    if (createDialogOpen) setPulseDialogReady(true)
  }, [createDialogOpen])

  // URL → app-state sync. MainTabRouter/SubPageRouter render from useAppState,
  // so without this a direct load / refresh of /discover, /events, etc. would
  // show the default tab or a blank sub-page.
  const pathname = location.pathname
  useEffect(() => {
    if (/^\/venue\//.test(pathname)) return
    const requested = new URLSearchParams(location.search).get('city')
    if (requested && requested !== selectedMarketKey && coastCities.some(c=>c.key===requested)) {
      setSelectedMarketKey(requested)
    }
  }, [location.search, pathname, coastCities, selectedMarketKey, setSelectedMarketKey])
  useEffect(() => {
    const venueMatch = pathname.match(/^\/venue\/([^/]+)/)
    if (!venueMatch) return
    const key = coastCityKeyForVenueId(venueMatch[1])
    if (key && key !== selectedMarketKey) setSelectedMarketKey(key)
  }, [pathname, selectedMarketKey, setSelectedMarketKey])
  useEffect(() => {
    if (isTabPath(pathname)) {
      setActiveTab(deriveActiveTab(pathname))
      setSubPage(null)
      return
    }
    const sub = deriveSubPage(pathname)
    if (sub) setSubPage(sub)
  }, [pathname, setActiveTab, setSubPage])

  // Magic-link / Google land on Site URL (origin `/`), not /auth.
  // Consume persisted next= only when a session newly hydrates.
  const hadSessionRef = useRef(false)
  useEffect(() => {
    if (authLoading) return
    const justSignedIn = Boolean(session) && !hadSessionRef.current
    hadSessionRef.current = Boolean(session)
    if (!justSignedIn) return
    attributePendingReferralOnAuth()
    if (pathname === AUTH_PATH) return
    if (!readPersistedAuthNext()) return
    const next = consumeAuthReturnPath({ search: location.search })
    const current = `${pathname}${location.search}`
    if (next && next !== current) navigate(next, { replace: true })
  }, [authLoading, location.search, navigate, pathname, session])

  const handlers = useAppHandlers()
  const { handleSubmitPulse, handleStoryReact } = handlers

  const activeCityName = coastCityByKey(selectedMarketKey)?.city ?? 'Seattle'
  useIosNativeRuntime({
    userId: isPlaceholder ? null : session?.user?.id ?? null,
    city: activeCityName,
    venues: state.visibleVenues ?? venues,
    pulses,
  })

  const handleTabChange = (tab: Parameters<typeof navigateToTab>[0]) => {
    navigateToTab(tab)
    void Platform.haptics('selection')
  }

  // Share /venue/:id deep links skip first-run onboarding. Plain `/` does not.
  const bypassFirstRun = shouldBypassFirstRunOnboarding({
    pathname,
    search: location.search,
  })
  useEffect(() => {
    if (bypassFirstRun && hasCompletedOnboarding === false) {
      setHasCompletedOnboarding(true)
    }
  }, [bypassFirstRun, hasCompletedOnboarding, setHasCompletedOnboarding])

  // ── Onboarding gate ──────────────────────
  if (hasCompletedOnboarding === false && !bypassFirstRun) {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <OnboardingFlow
          onComplete={(prefs: OnboardingPreferences) => {
            try {
              localStorage.setItem('pulse.taste', JSON.stringify({favoriteCategories:prefs.favoriteCategories,preferredTimes:prefs.preferredTimes}))
            } catch { /* Optional local preferences */ }
            if (prefs.favoriteCategories.length > 0) {
              setCurrentUser((prev) =>
                prev ? { ...prev, favoriteCategories: prefs.favoriteCategories } : prev!,
              )
            }
            setHasCompletedOnboarding(true)
          }}
        />
      </Suspense>
    )
  }

  // Sign-in is opt-in for write actions. Do not replace map + venues.
  if (pathname === AUTH_PATH) {
    if (authLoading) {
      return <PageSkeleton />
    }
    // Real sessions can leave /auth. Guests — including local placeholder
    // mode — must stay here when Follow / write sends them to sign in.
    if (session) {
      const next = consumeAuthReturnPath({ search: location.search })
      return <Navigate to={next} replace />
    }
    return (
      <Suspense fallback={<PageSkeleton />}>
        <AuthGate />
      </Suspense>
    )
  }

  if (shouldBlockDiscoveryForAuth({
    isPlaceholder,
    hasSession: Boolean(session),
    authLoading,
    hasCompletedOnboarding: Boolean(hasCompletedOnboarding),
  })) {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <AuthGate />
      </Suspense>
    )
  }

  // ── Loading gate ─────────────────────────
  // A shared /venue/:id should paint that room's energy without waiting
  // for the full Seattle catalog. Other routes still wait.
  const venueDeepLink = isVenueDeepLinkPath(pathname)
  if ((!venues || !currentUser || !pulses) && !venueDeepLink) {
    const onMap = pathname === '/' || pathname === '/map'
    return onMap ? <MapHomeSkeleton /> : <PageSkeleton />
  }
  if (!currentUser) {
    return <PageSkeleton />
  }

  // ── Admin dashboard ──────────────────────
  if (showAdminDashboard && socialDashboardEnabled && venues && pulses) {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <SocialPulseDashboard
          venues={venues}
          pulses={pulses}
          onBack={() => setShowAdminDashboard(false)}
        />
      </Suspense>
    )
  }

  // The AppHeader is repeated on every main tab route; extract to keep JSX
  // readable and avoid re-declaring its prop bag inline 5 times.
  const headerProps = {
    locationName,
    isTracking,
    hasRealtimeLocation: !!realtimeLocation,
    locationPermissionDenied,
    currentTime,
    queuedPulseCount,
    selectedMarketKey,
    coastCities,
    onMarketChange: setSelectedMarketKey,
  }

  // MainTabRouter / SubPageRouter read activeTab / subPage from app state.
  const wrapTab = () => (
    <>
      {activeTab !== 'map' && activeTab !== 'trending' && <AppHeader {...headerProps} />}
      <MainTabRouter />
    </>
  )

  // ── Main shell with routes ───────────────────────
  return (
    <main className="min-h-[100dvh] bg-background pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))]">
      <OfflineBanner />
      <Toaster position="top-center" theme="dark" />

      <Routes>
        {/* Neighborhood pages — guest-safe, no GPS */}
        <Route
          path="/n/:slug"
          element={(
            <Suspense fallback={<PageSkeleton />}>
              <NeighborhoodPage />
            </Suspense>
          )}
        />

        {/* Invite, pulse deep link, and PWA share target */}
        <Route
          path="/invite/:code"
          element={(
            <Suspense fallback={<PageSkeleton />}>
              <InviteRoute />
            </Suspense>
          )}
        />
        <Route
          path="/pulse/:id"
          element={(
            <Suspense fallback={<PageSkeleton />}>
              <PulseRoute />
            </Suspense>
          )}
        />
        <Route
          path="/share"
          element={(
            <Suspense fallback={<PageSkeleton />}>
              <ShareTargetRoute />
            </Suspense>
          )}
        />

        {/* Venue detail page */}
        <Route path="/venue/:venueId" element={<VenueRoute />} />
        <Route
          path="/venue/:venueId/inbox"
          element={(
            <ProtectedRoute>
              <VenueInboxRoute />
            </ProtectedRoute>
          )}
        />

        {/* Admin-only: structured venue metadata editor. Non-admins get a 403
            rendered by VenueMetadataRoute itself. */}
        <Route
          path="/admin/venues/:id/metadata"
          element={
            <Suspense fallback={<PageSkeleton />}>
              <VenueMetadataRoute />
            </Suspense>
          }
        />
        <Route
          path="/ops"
          element={(
            <ProtectedRoute>
              <Suspense fallback={<PageSkeleton />}>
                <OpsQueuePage />
              </Suspense>
            </ProtectedRoute>
          )}
        />

        {/* Sub-pages */}
        <Route path="/events" element={<SubPageRouter />} />
        <Route path="/crews" element={<SubPageRouter />} />
        <Route path="/achievements" element={<SubPageRouter />} />
        <Route path="/insights" element={<SubPageRouter />} />
        <Route path="/neighborhoods" element={<SubPageRouter />} />
        <Route path="/playlists" element={<SubPageRouter />} />
        <Route path="/settings" element={<SubPageRouter />} />
        <Route path="/integrations" element={<SubPageRouter />} />
        <Route path="/moderation" element={<SubPageRouter />} />
        <Route path="/challenges" element={<SubPageRouter />} />
        <Route path="/my-tickets" element={<SubPageRouter />} />
        <Route path="/night-planner" element={<SubPageRouter />} />

        <Route path="/owner" element={<ProtectedRoute><OwnerWorkspace /></ProtectedRoute>} />
        {/* Keep old invite links working, while defaulting to Tonight. */}
        <Route path="/discover" element={wrapTab()} />
        <Route path="/map" element={wrapTab()} />
        <Route path="/trending" element={wrapTab()} />
        <Route path="/notifications" element={wrapTab()} />
        <Route path="/profile" element={wrapTab()} />
        <Route path="/" element={new URLSearchParams(location.search).has('here') ? <Navigate replace to={'/map'+location.search}/> : wrapTab()} />

        {/* Catch-all: redirect to home */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>

      <AnimatePresence>
        {storyViewerOpen && storyViewerStories.length > 0 && (
          <Suspense fallback={null}>
            <StoryViewer
              stories={storyViewerStories}
              currentUserId={currentUser.id}
              onClose={() => setStoryViewerOpen(false)}
              onReact={handleStoryReact}
            />
          </Suspense>
        )}
      </AnimatePresence>

      <BottomNav
        activeTab={activeTab}
        onTabChange={handleTabChange}
        onPost={()=>state.sortedVenues.length===1 ? handlers.handleCreatePulse(state.sortedVenues[0].id) : navigate('/trending?post=1')}
        unreadNotifications={unreadNotificationCount}
      />

      {pulseDialogReady && (
        <Suspense fallback={null}>
          <CreatePulseDialog
            open={createDialogOpen}
            onClose={() => setCreateDialogOpen(false)}
            venue={venueForPulse}
            userLocation={realtimeLocation ?? null}
            onSubmit={handleSubmitPulse}
          />
        </Suspense>
      )}

    </main>
  )
}
