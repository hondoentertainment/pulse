import { lazy, Suspense, type ReactNode } from 'react'
import { useAppState } from '@/hooks/use-app-state'
import { useAppHandlers } from '@/hooks/use-app-handlers'
import { useSupabaseAuth } from '@/hooks/use-supabase-auth'
import { useOperatorAccess } from '@/hooks/use-operator-access'
import { deriveSubPage, useRouteNavigation } from '@/hooks/use-route-navigation'
import { CaretLeft, Plugs, ShieldCheck } from '@phosphor-icons/react'
import { toast } from 'sonner'

const AchievementsPage = lazy(() => import('@/components/AchievementsPage').then(m => ({ default: m.AchievementsPage })))
const EventsPage = lazy(() => import('@/components/EventsPage').then(m => ({ default: m.EventsPage })))
const CrewPage = lazy(() => import('@/components/CrewPage').then(m => ({ default: m.CrewPage })))
const InsightsPage = lazy(() => import('@/components/InsightsPage').then(m => ({ default: m.InsightsPage })))
const NeighborhoodView = lazy(() => import('@/components/NeighborhoodView').then(m => ({ default: m.NeighborhoodView })))
const PlaylistsPage = lazy(() => import('@/components/PlaylistsPage').then(m => ({ default: m.PlaylistsPage })))
const SettingsPage = lazy(() => import('@/components/SettingsPage').then(m => ({ default: m.SettingsPage })))
const IntegrationHub = lazy(() => import('@/components/IntegrationHub').then(m => ({ default: m.IntegrationHub })))
const ModerationQueuePage = lazy(() => import('@/components/ModerationQueuePage').then(m => ({ default: m.ModerationQueuePage })))
const NightPlannerPage = lazy(() => import('@/components/NightPlannerPage').then(m => ({ default: m.NightPlannerPage })))
const OwnerDashboardPage = lazy(() => import('@/components/OwnerDashboardPage').then(m => ({ default: m.OwnerDashboardPage })))
const PersonalChallengesPage = lazy(() => import('@/components/PersonalChallengesPage').then(m => ({ default: m.PersonalChallengesPage })))
const ParkedTicketsPage = lazy(() => import('@/components/ParkedTicketsPage').then(m => ({ default: m.ParkedTicketsPage })))

const pageFallback = <div className="min-h-screen bg-background flex items-center justify-center"><p className="text-muted-foreground">Loading...</p></div>

export function SubPageRouter() {
  const state = useAppState()
  const { navigate, navigateBack, location } = useRouteNavigation()
  const { handleEventsUpdate } = useAppHandlers()
  const { updateProfile } = useSupabaseAuth()
  const { canModerate, isLoading: authLoading } = useOperatorAccess({ checkClaims: false })
  const {
    subPage, setSubPage,
    currentUser, moderatedPulses, venues, visibleVenues, crews, crewCheckIns,
    events, playlists, pulses, pulsesWithUsers, contentReports,
    userLocation, followedVenues, integrationVenue, setIntegrationVenue,
    integrationsEnabled, setSelectedVenue, setSimulatedLocation,
    setCrews, setCrewCheckIns, setPlaylists,
    setContentReports,
  } = state

  const activeSubPage = subPage ?? deriveSubPage(location.pathname)
  if (!activeSubPage || !currentUser || !venues) return null

  const handleBack = () => navigateBack('/discover')
  const catalogVenues = visibleVenues.length > 0 ? visibleVenues : venues
  const people = Array.from(
    new Map((pulsesWithUsers || []).map((pulse) => [pulse.user.id, pulse.user])).values(),
  )

  const config: Record<string, () => ReactNode> = {
    achievements: () => (
      <>
        <Suspense fallback={pageFallback}>
          <AchievementsPage currentUser={currentUser} pulses={moderatedPulses} venues={venues} crews={crews || []} onBack={handleBack} />
        </Suspense>
      </>
    ),
    events: () => (
      <>
        <Suspense fallback={pageFallback}>
          <EventsPage venues={catalogVenues} events={events || []} currentUserId={currentUser.id} onBack={handleBack} onEventUpdate={handleEventsUpdate} onVenueClick={(venue) => { setSelectedVenue(venue); navigate('/venue/'+venue.id) }} />
        </Suspense>
      </>
    ),
    crews: () => (
      <>
        <Suspense fallback={pageFallback}>
          <CrewPage currentUser={currentUser} allUsers={people} crews={crews || []} crewCheckIns={crewCheckIns || []} venues={catalogVenues} onBack={handleBack} onCrewsUpdate={setCrews} onCheckInsUpdate={setCrewCheckIns} />
        </Suspense>
      </>
    ),
    insights: () => (
      <>
        <Suspense fallback={pageFallback}>
          <InsightsPage currentUser={currentUser} pulses={moderatedPulses} venues={venues} onBack={handleBack} />
        </Suspense>
      </>
    ),
    neighborhoods: () => (
      <>
        <Suspense fallback={pageFallback}>
          <NeighborhoodView venues={catalogVenues} pulses={moderatedPulses} onBack={handleBack} onVenueClick={(venue) => { setSelectedVenue(venue); navigate('/venue/'+venue.id) }} />
        </Suspense>
      </>
    ),
    playlists: () => (
      <>
        <Suspense fallback={pageFallback}>
          <PlaylistsPage currentUser={currentUser} playlists={playlists || []} pulses={pulses || []} venues={venues} onBack={handleBack} onPlaylistsUpdate={setPlaylists} />
        </Suspense>
      </>
    ),
    settings: () => (
      <>
        <Suspense fallback={pageFallback}>
          <SettingsPage currentUser={currentUser} onBack={handleBack} onUpdateUser={updateProfile} onCityChange={(loc) => { setSimulatedLocation(loc); toast.success('Location updated') }} />
        </Suspense>
      </>
    ),
    moderation: () => {
      if (authLoading) return pageFallback
      if (!canModerate) {
        return (
          <div className="min-h-screen bg-background pb-20">
            <div className="sticky top-0 z-30 border-b border-border bg-background/80 backdrop-blur-lg">
              <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
                <button type="button" onClick={handleBack} className="-ml-2 rounded-lg p-2 hover:bg-muted" aria-label="Back">
                  <CaretLeft size={24} />
                </button>
                <div className="flex items-center gap-2">
                  <ShieldCheck size={24} weight="fill" className="text-primary" />
                  <h1 className="text-xl font-bold">Moderation Queue</h1>
                </div>
              </div>
            </div>
            <div className="mx-auto max-w-2xl px-4 py-10">
              <div className="rounded-2xl border border-border bg-card p-6 space-y-4">
                <div className="space-y-1.5">
                  <h2 className="text-base font-semibold">Moderator access required</h2>
                  <p className="text-sm text-muted-foreground">
                    This queue is reserved for authorized Pulse moderators. You can continue exploring venues and events from Discover.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/discover')}
                  className="inline-flex items-center justify-center rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors"
                >
                  Back to Discover
                </button>
              </div>
            </div>
          </div>
        )
      }
      return (
        <>
          <Suspense fallback={pageFallback}>
            <ModerationQueuePage reports={contentReports || []} onBack={handleBack} onUpdateReports={setContentReports} />
          </Suspense>
        </>
      )
    },
    'owner-dashboard': () => (
      <>
        <Suspense fallback={pageFallback}>
          <OwnerDashboardPage currentUser={currentUser} venues={catalogVenues} pulses={pulses || []} onBack={handleBack} />
        </Suspense>
      </>
    ),
    'night-planner': () => (
      <>
        <Suspense fallback={pageFallback}>
          <NightPlannerPage
            currentUser={currentUser}
            allUsers={people}
            venues={catalogVenues}
            pulses={pulses || []}
            crews={crews || []}
            userLocation={userLocation}
            onBack={handleBack}
            onVenueClick={(venue) => { setSelectedVenue(venue); navigate('/venue/'+venue.id) }}
          />
        </Suspense>
      </>
    ),
    challenges: () => (
      <>
        <Suspense fallback={pageFallback}>
          <PersonalChallengesPage
            currentUserId={currentUser.id}
            pulses={pulses || []}
            followedVenueIds={followedVenues.map((venue) => venue.id)}
            venues={catalogVenues}
            onBack={handleBack}
          />
        </Suspense>
      </>
    ),
    'my-tickets': () => (
      <>
        <Suspense fallback={pageFallback}>
          <ParkedTicketsPage onBack={handleBack} />
        </Suspense>
      </>
    ),
    integrations: () => {
      if (!integrationVenue || !integrationsEnabled) {
        return (
          <div className="min-h-screen bg-background pb-20">
            <div className="sticky top-0 z-30 border-b border-border bg-background/80 backdrop-blur-lg">
              <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
                <button type="button" onClick={handleBack} className="-ml-2 rounded-lg p-2 hover:bg-muted" aria-label="Back">
                  <CaretLeft size={24} />
                </button>
                <div className="flex items-center gap-2">
                  <Plugs size={24} weight="fill" className="text-primary" />
                  <h1 className="text-xl font-bold">Venue Integrations</h1>
                </div>
              </div>
            </div>
            <div className="mx-auto max-w-2xl px-4 py-10">
              <div className="rounded-2xl border border-border bg-card p-6 space-y-4">
                <div className="space-y-1.5">
                  <h2 className="text-base font-semibold">Select a venue first</h2>
                  <p className="text-sm text-muted-foreground">
                    {!integrationsEnabled
                      ? 'Venue integrations are currently unavailable. Return to Discover to browse active venues.'
                      : 'Venue integrations require an active venue selection. Open a venue page first to view rideshare, music, and reservation links.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/discover')}
                  className="inline-flex items-center justify-center rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors"
                >
                  Explore Venues
                </button>
              </div>
            </div>
          </div>
        )
      }
      return (
        <>
          <Suspense fallback={pageFallback}>
            <IntegrationHub
              venue={integrationVenue}
              userLocation={userLocation}
              venues={venues}
              currentUser={currentUser}
              pulses={pulses || []}
              onBack={() => {
                setSubPage(null)
                setIntegrationVenue(null)
                handleBack()
              }}
              onVenueClick={(venue) => {
                setSubPage(null)
                setIntegrationVenue(null)
                setSelectedVenue(venue)
                navigate('/venue/' + venue.id)
              }}
            />
          </Suspense>
        </>
      )
    },
  }

  const render = config[activeSubPage]
  return render ? render() : null
}
