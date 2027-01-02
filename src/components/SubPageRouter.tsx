import { lazy, Suspense, type ReactNode } from 'react';
import { useAppState } from '@/hooks/use-app-state';
import { useAppHandlers } from '@/hooks/use-app-handlers';
import { useSupabaseAuth } from '@/hooks/use-supabase-auth';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';

const AchievementsPage = lazy(() =>
  import('@/components/AchievementsPage').then(m => ({ default: m.AchievementsPage }))
);
const EventsPage = lazy(() =>
  import('@/components/EventsPage').then(m => ({ default: m.EventsPage }))
);
const CrewPage = lazy(() => import('@/components/CrewPage').then(m => ({ default: m.CrewPage })));
const InsightsPage = lazy(() =>
  import('@/components/InsightsPage').then(m => ({ default: m.InsightsPage }))
);
const NeighborhoodView = lazy(() =>
  import('@/components/NeighborhoodView').then(m => ({ default: m.NeighborhoodView }))
);
const PlaylistsPage = lazy(() =>
  import('@/components/PlaylistsPage').then(m => ({ default: m.PlaylistsPage }))
);
const SettingsPage = lazy(() =>
  import('@/components/SettingsPage').then(m => ({ default: m.SettingsPage }))
);
const IntegrationHub = lazy(() =>
  import('@/components/IntegrationHub').then(m => ({ default: m.IntegrationHub }))
);
const ModerationQueuePage = lazy(() =>
  import('@/components/ModerationQueuePage').then(m => ({ default: m.ModerationQueuePage }))
);
const NightPlannerPage = lazy(() =>
  import('@/components/NightPlannerPage').then(m => ({ default: m.NightPlannerPage }))
);
const OwnerDashboardPage = lazy(() =>
  import('@/components/OwnerDashboardPage').then(m => ({ default: m.OwnerDashboardPage }))
);
const PersonalChallengesPage = lazy(() =>
  import('@/components/PersonalChallengesPage').then(m => ({ default: m.PersonalChallengesPage }))
);
const ParkedTicketsPage = lazy(() =>
  import('@/components/ParkedTicketsPage').then(m => ({ default: m.ParkedTicketsPage }))
);

const pageFallback = (
  <div className="min-h-screen bg-background flex items-center justify-center">
    <p className="text-muted-foreground">Loading...</p>
  </div>
);

export function SubPageRouter() {
  const state = useAppState();
  const navigate = useNavigate();
  const { handleEventsUpdate } = useAppHandlers();
  const { updateProfile } = useSupabaseAuth();
  const {
    subPage,
    setSubPage,
    currentUser,
    moderatedPulses,
    venues,
    visibleVenues,
    crews,
    crewCheckIns,
    events,
    playlists,
    pulses,
    pulsesWithUsers,
    contentReports,
    userLocation,
    followedVenues,
    integrationVenue,
    setIntegrationVenue,
    integrationsEnabled,
    setSelectedVenue,
    setSimulatedLocation,
    setCrews,
    setCrewCheckIns,
    setPlaylists,
    setContentReports,
  } = state;

  if (!subPage || !currentUser || !venues) return null;

  const catalogVenues = visibleVenues.length > 0 ? visibleVenues : venues;
  const people = Array.from(
    new Map((pulsesWithUsers || []).map(pulse => [pulse.user.id, pulse.user])).values()
  );

  const config: Record<string, () => ReactNode> = {
    achievements: () => (
      <>
        <Suspense fallback={pageFallback}>
          <AchievementsPage
            currentUser={currentUser}
            pulses={moderatedPulses}
            venues={venues}
            crews={crews || []}
            onBack={() => navigate('/profile')}
          />
        </Suspense>
      </>
    ),
    events: () => (
      <>
        <Suspense fallback={pageFallback}>
          <EventsPage
            venues={catalogVenues}
            events={events || []}
            currentUserId={currentUser.id}
            onBack={() => navigate('/profile')}
            onEventUpdate={handleEventsUpdate}
            onVenueClick={venue => {
              setSelectedVenue(venue);
              navigate('/venue/' + venue.id);
            }}
          />
        </Suspense>
      </>
    ),
    crews: () => (
      <>
        <Suspense fallback={pageFallback}>
          <CrewPage
            currentUser={currentUser}
            allUsers={people}
            crews={crews || []}
            crewCheckIns={crewCheckIns || []}
            venues={catalogVenues}
            onBack={() => navigate('/profile')}
            onCrewsUpdate={setCrews}
            onCheckInsUpdate={setCrewCheckIns}
          />
        </Suspense>
      </>
    ),
    insights: () => (
      <>
        <Suspense fallback={pageFallback}>
          <InsightsPage
            currentUser={currentUser}
            pulses={moderatedPulses}
            venues={venues}
            onBack={() => navigate('/profile')}
          />
        </Suspense>
      </>
    ),
    neighborhoods: () => (
      <>
        <Suspense fallback={pageFallback}>
          <NeighborhoodView
            venues={catalogVenues}
            pulses={moderatedPulses}
            onBack={() => navigate('/profile')}
            onVenueClick={venue => {
              setSelectedVenue(venue);
              navigate('/venue/' + venue.id);
            }}
          />
        </Suspense>
      </>
    ),
    playlists: () => (
      <>
        <Suspense fallback={pageFallback}>
          <PlaylistsPage
            currentUser={currentUser}
            playlists={playlists || []}
            pulses={pulses || []}
            venues={venues}
            onBack={() => navigate('/profile')}
            onPlaylistsUpdate={setPlaylists}
          />
        </Suspense>
      </>
    ),
    settings: () => (
      <>
        <Suspense fallback={pageFallback}>
          <SettingsPage
            currentUser={currentUser}
            onBack={() => navigate('/profile')}
            onUpdateUser={updateProfile}
            onCityChange={loc => {
              setSimulatedLocation(loc);
              toast.success('Location updated');
            }}
          />
        </Suspense>
      </>
    ),
    moderation: () => (
      <>
        <Suspense fallback={pageFallback}>
          <ModerationQueuePage
            reports={contentReports || []}
            onBack={() => navigate('/profile')}
            onUpdateReports={setContentReports}
          />
        </Suspense>
      </>
    ),
    'owner-dashboard': () => (
      <>
        <Suspense fallback={pageFallback}>
          <OwnerDashboardPage
            currentUser={currentUser}
            venues={catalogVenues}
            pulses={pulses || []}
            onBack={() => navigate('/profile')}
          />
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
            onBack={() => navigate('/profile')}
            onVenueClick={venue => {
              setSelectedVenue(venue);
              navigate('/venue/' + venue.id);
            }}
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
            followedVenueIds={followedVenues.map(venue => venue.id)}
            venues={catalogVenues}
            onBack={() => navigate('/profile')}
          />
        </Suspense>
      </>
    ),
    'my-tickets': () => (
      <>
        <Suspense fallback={pageFallback}>
          <ParkedTicketsPage onBack={() => navigate('/profile')} />
        </Suspense>
      </>
    ),
    integrations: () => {
      if (!integrationVenue || !integrationsEnabled) return null;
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
                setSubPage(null);
                setIntegrationVenue(null);
              }}
              onVenueClick={venue => {
                setSubPage(null);
                setIntegrationVenue(null);
                setSelectedVenue(venue);
              }}
            />
          </Suspense>
        </>
      );
    },
  };

  const render = config[subPage];
  return render ? render() : null;
}
