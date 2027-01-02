import { useCallback, useMemo } from 'react';
import { queryClient } from '@/lib/query-client';
import { useAppState } from '@/hooks/use-app-state';
import type { Pulse, EnergyRating, GroupedNotification } from '@/lib/types';
import type { ContentReport } from '@/lib/content-moderation';
import type { VenueEvent } from '@/lib/events';
import { calculateUserCredibility } from '@/lib/credibility';
import { checkUserRateLimit, detectAbuse } from '@/lib/rate-limiter';
import { announce } from '@/lib/accessibility';
import { calculatePulseScore, canPostPulse } from '@/lib/pulse-engine';
import { COOLDOWN_MINUTES } from '@/lib/types';
import { toast } from 'sonner';
import { updateHashtagUsage } from '@/lib/seeded-hashtags';
import { updateVenueWithCheckIn } from '@/lib/venue-trending';

import { postEventToApi } from '@/lib/server-api';
import { togglePulseReactionInSupabase, uploadPulseToSupabase } from '@/lib/supabase-api';
import { hasSupabaseConfig } from '@/lib/supabase';
import { trackEvent } from '@/lib/analytics';
import { isPromotionActive, recordImpression, recordClick } from '@/lib/promoted-discoveries';
import { createStory } from '@/lib/stories';
import { initiateCrewCheckIn, getUserCrews, getActiveCrewCheckIns } from '@/lib/crew-mode';
import type { TabId } from '@/components/BottomNav';
import { useNavigate } from 'react-router-dom';
import { useSupabaseAuth } from '@/hooks/use-supabase-auth';
import {
  closeComposerForAuthRedirect,
  getCreatePulseAuthRedirect,
  getWriteAuthRedirect,
  WRITE_AUTH_COPY,
} from '@/lib/guest-discovery';
import { venueComposePath } from '@/lib/auth-return-intent';
import { findWritableVenue } from '@/lib/city-catalog';
import { sanitizeDoorChips, type DoorChip } from '@/lib/door-chips';

import {
  CheckInData,
  CrewTonightData,
  DoorPinData,
  FollowData,
  PulseAgreeData,
  PulseData,
  PulseReplyData,
  USE_SUPABASE_BACKEND,
  UserBlockData,
  VenueFollowData,
} from '@/lib/data';
import { createReport } from '@/lib/content-moderation';
import { HIDE_PULSE_REASON } from '@/lib/pulse-hide';
import { FRIEND_FOLLOW_COPY } from '@/lib/friends-follow';
import { nextFollowedVenueIds, VENUE_FOLLOW_COPY } from '@/lib/venue-follows';
import { checkPulseRateLimit, pulseRateLimitFromUnknown } from '@/lib/pulse-rate-limit';
import { offerPushNotifyAfter } from '@/lib/push-notify-affordance';
import { getUserIdOrNull } from '@/lib/auth/require-auth';
import {
  inAppNotifyHref,
  mergeOwnerReplyNotices,
  type OwnerReplyNoticeInput,
} from '@/lib/in-app-notify';
import { evaluateLocationProof, validateLiveReviewCaption } from '@/lib/live-reviews';
import { getVenueSharePreviewUrl } from '@/lib/sharing';
import { track } from '@/lib/observability/analytics';
import { trackFunnel } from '@/lib/funnel-events';
import { enqueuePulse, isOnline } from '@/lib/offline-queue';
import { getCombinedPendingCount } from '@/lib/offline-sync';

function milesBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 3958.8;
  const toR = (x: number) => (x * Math.PI) / 180;
  const dLat = toR(b.lat - a.lat);
  const dLng = toR(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function useAppHandlers() {
  const state = useAppState();
  const navigate = useNavigate();
  const { updateProfile, session, isPlaceholder } = useSupabaseAuth();
  const {
    venues,
    pulses,
    currentUser,
    userLocation,
    setActiveTab,
    setSelectedVenue,
    setPulses,
    setVenues,
    setNotifications,
    setHashtags,
    setStories,
    setEvents,
    setCrewCheckIns,
    setPromotions,
    setContentReports,
    setUserBlocks,
    venueForPulse,
    setVenueForPulse,
    setCreateDialogOpen,
    setQueuedPulseCount,
    notificationSettings,
    crewCheckIns,
    crews,
  } = state;

  const handleCreatePulse = useCallback(
    (venueId: string) => {
      const authRedirect = getCreatePulseAuthRedirect({
        isPlaceholder,
        hasSession: Boolean(session),
        next: venueComposePath(venueId),
      });
      if (authRedirect) {
        closeComposerForAuthRedirect({ setCreateDialogOpen, setVenueForPulse });
        toast.error(WRITE_AUTH_COPY.create.title, {
          description: WRITE_AUTH_COPY.create.description,
        });
        navigate(authRedirect);
        return;
      }

      if (!venues || !currentUser || !pulses) return;
      const venue = findWritableVenue(venues, venueId);
      if (!venue) return;

      const userPulses = pulses.filter(p => p.userId === currentUser.id);
      const cooldownCheck = canPostPulse(venue.id, userPulses, COOLDOWN_MINUTES);
      if (!cooldownCheck.canPost) {
        toast.error('Cooldown active', {
          description: `Wait ${cooldownCheck.remainingMinutes}m before posting here again`,
        });
        return;
      }
      setVenueForPulse(venue);
      setCreateDialogOpen(true);
    },
    [
      currentUser,
      isPlaceholder,
      navigate,
      pulses,
      session,
      setCreateDialogOpen,
      setVenueForPulse,
      venues,
    ]
  );

  const handleSubmitPulse = useCallback(
    async (data: {
      energyRating: EnergyRating;
      caption: string;
      photos: string[];
      video?: string;
      hashtags?: string[];
      kind?: 'pulse' | 'review';
      locationVerified?: boolean;
      doorChips?: DoorChip[];
    }) => {
      const writeRedirect = getWriteAuthRedirect({
        isPlaceholder,
        hasSession: Boolean(session),
      });
      if (writeRedirect) {
        closeComposerForAuthRedirect({ setCreateDialogOpen, setVenueForPulse });
        toast.error(WRITE_AUTH_COPY.review.title, {
          description: WRITE_AUTH_COPY.review.description,
        });
        navigate(writeRedirect);
        return { error: WRITE_AUTH_COPY.review.description };
      }

      if (!venueForPulse || !currentUser || !venues) return { error: 'Pick a venue first' };

      const wantsReview = (data.kind ?? 'review') === 'review' && data.caption.trim().length > 0;
      const captionCheck = wantsReview
        ? validateLiveReviewCaption(data.caption)
        : { ok: true as const, caption: (data.caption ?? '').trim() };
      if (!captionCheck.ok) {
        toast.error(captionCheck.error ?? 'Caption is required for a live review');
        return { error: captionCheck.error ?? 'Caption is required for a live review' };
      }

      if (USE_SUPABASE_BACKEND) {
        const userId = await getUserIdOrNull();
        if (!userId) {
          closeComposerForAuthRedirect({ setCreateDialogOpen, setVenueForPulse });
          toast.error(WRITE_AUTH_COPY.review.title, {
            description: WRITE_AUTH_COPY.review.description,
          });
          navigate(writeRedirect ?? '/auth');
          return { error: WRITE_AUTH_COPY.review.description };
        }
      }

      const recentActions = (pulses || [])
        .filter(pulse => pulse.userId === currentUser.id)
        .map(pulse => ({
          action: 'pulse_create',
          timestamp: new Date(pulse.createdAt).getTime(),
          metadata: { energyRating: pulse.energyRating },
        }));
      recentActions.push({
        action: 'pulse_create',
        timestamp: Date.now(),
        metadata: { energyRating: data.energyRating },
      });

      const abuseSignals = detectAbuse(currentUser.id, recentActions);
      const highSeverity = abuseSignals.find(s => s.severity === 'high');
      if (highSeverity) {
        toast.error('Pulse blocked for safety checks', { description: highSeverity.description });
        return { error: highSeverity.description };
      }
      if (abuseSignals.some(s => s.severity === 'medium'))
        toast.warning('Unusual posting pattern detected', {
          description: 'Please keep pulses authentic to avoid temporary restrictions',
        });

      const rateCheck = checkUserRateLimit(currentUser.id, 'pulse_create');
      if (!rateCheck.allowed) {
        toast.error('Slow down!', {
          description: `Try again in ${Math.ceil(rateCheck.retryAfterMs / 1000)}s`,
        });
        return { error: `Try again in ${Math.ceil(rateCheck.retryAfterMs / 1000)}s` };
      }
      const windowCheck = checkPulseRateLimit({
        userId: currentUser.id,
        venueId: venueForPulse.id,
        pulses: pulses || [],
      });
      if (!windowCheck.allowed) {
        toast.error(windowCheck.message);
        return { error: windowCheck.message };
      }

      const now = new Date();
      const expiresAt = new Date(now.getTime() + 90 * 60 * 1000);
      const previousScore = venueForPulse.pulseScore;
      const userCredibility = calculateUserCredibility(currentUser, pulses || []);
      const activeCrewCheckIns = getActiveCrewCheckIns(crewCheckIns || [], venueForPulse.id);
      const currentCrewCheckIn = activeCrewCheckIns.find(
        ci => ci.initiatorId === currentUser.id || ci.confirmations[currentUser.id]
      );
      const today = now.toISOString().split('T')[0];
      const venuePulsesToday = (pulses || []).filter(
        p =>
          p.venueId === venueForPulse.id &&
          new Date(p.createdAt).toISOString().split('T')[0] === today
      );
      const isPioneer = venuePulsesToday.length === 0;

      const locationProof = evaluateLocationProof(userLocation, venueForPulse.location);
      const locationVerified = data.locationVerified ?? locationProof.locationVerified;

      const newPulse = {
        id: crypto.randomUUID(),
        userId: currentUser.id,
        venueId: venueForPulse.id,
        crewId: currentCrewCheckIn?.crewId,
        photos: data.photos,
        video: data.video,
        energyRating: data.energyRating,
        caption: captionCheck.caption,
        hashtags: data.hashtags || [],
        createdAt: now.toISOString(),
        expiresAt: expiresAt.toISOString(),
        reactions: {
          fire: [] as string[],
          eyes: [] as string[],
          skull: [] as string[],
          lightning: [] as string[],
        },
        views: 0,
        isPending: true,
        credibilityWeight: userCredibility,
        isPioneer,
        kind: wantsReview ? ('review' as const) : ('pulse' as const),
        locationVerified,
        hasBody: true,
        doorChips: sanitizeDoorChips(data.doorChips),
      };

      setPulses(current => {
        if (!current) return [newPulse];
        return [newPulse, ...current];
      });
      queryClient.setQueryData(['pulses'], (current: Pulse[] | undefined) => {
        if (!current) return [newPulse];
        return [newPulse, ...current];
      });

      const story = createStory(newPulse, currentUser, venueForPulse.name);
      setStories(current => {
        if (!current) return [story];
        return [story, ...current];
      });

      if (data.hashtags && data.hashtags.length > 0) {
        setHashtags(currentHashtags => {
          if (!currentHashtags) return [];
          return currentHashtags.map(tag =>
            data.hashtags!.includes(tag.name) ? updateHashtagUsage(tag, true) : tag
          );
        });
      }

      setVenues(currentVenues => {
        if (!currentVenues) return [];
        return currentVenues.map(v =>
          v.id === venueForPulse.id ? updateVenueWithCheckIn(v, newPulse) : v
        );
      });

      const history = currentUser.venueCheckInHistory || {};
      let newStreak = currentUser.postStreak || 0;
      if (currentUser.lastPostDate !== today) {
        if (currentUser.lastPostDate) {
          const diff = Math.ceil(
            Math.abs(new Date(today).getTime() - new Date(currentUser.lastPostDate).getTime()) /
              (1000 * 60 * 60 * 24)
          );
          newStreak = diff === 1 ? newStreak + 1 : 1;
        } else {
          newStreak = 1;
        }
      }
      void updateProfile({
        venueCheckInHistory: {
          ...history,
          [venueForPulse.id]: (history[venueForPulse.id] || 0) + 1,
        },
        postStreak: newStreak,
        lastPostDate: today,
      });

      if (isPioneer)
        toast.success('Pioneer! 🧗', {
          description: 'You dropped the first live review here today.',
        });
      if (!locationVerified) {
        toast.message('Posted as unverified', {
          description:
            locationProof.reason === 'outside_radius'
              ? 'You were outside the check-in radius.'
              : 'Location was unavailable, so this review is unmarked.',
        });
      }
      toast.success('Live review posted!', {
        description: `Your vibe at ${venueForPulse.name} is live`,
        action: {
          label: 'Copy link',
          onClick: () => {
            const url = getVenueSharePreviewUrl(venueForPulse.id);
            void navigator.clipboard?.writeText(url);
          },
        },
      });
      announce(`Live review posted at ${venueForPulse.name}`);
      if (navigator.vibrate) navigator.vibrate([20, 50, 20]);
      trackEvent({
        type: 'pulse_submit',
        timestamp: Date.now(),
        venueId: venueForPulse.id,
        energyRating: data.energyRating,
        hasPhoto: data.photos.length > 0,
        hasCaption: true,
        hashtagCount: data.hashtags?.length || 0,
      });
      const priorCount = (pulses || []).filter(pulse => pulse.userId === currentUser.id).length;
      const isFirstPulse = priorCount === 0;
      track('pulse_created', {
        pulseId: newPulse.id,
        venueId: venueForPulse.id,
        hasPhoto: data.photos.length > 0,
        hasCaption: true,
        hashtagCount: data.hashtags?.length || 0,
        energyRating: data.energyRating,
        kind: newPulse.kind,
        locationVerified,
        isFirstPulse,
      });
      if (isFirstPulse) {
        trackFunnel('first_pulse_create', { venueId: venueForPulse.id, guest: false });
      }

      const distMi = userLocation ? milesBetween(userLocation, venueForPulse.location) : undefined;
      const checkInInput = {
        venueId: venueForPulse.id,
        lat: userLocation?.lat,
        lng: userLocation?.lng,
        distanceFromVenueMi: distMi,
        crewId: currentCrewCheckIn?.crewId,
        source: (userLocation ? 'geo' : 'manual') as 'geo' | 'manual',
      };
      const notifyLivePayload = {
        venueId: venueForPulse.id,
        venueName: venueForPulse.name,
        caption: captionCheck.caption,
        energyRating: data.energyRating,
        lat: venueForPulse.location.lat,
        lng: venueForPulse.location.lng,
      };

      const queueOfflinePulse = () => {
        enqueuePulse({
          id: newPulse.id,
          venueId: venueForPulse.id,
          energyRating: data.energyRating,
          caption: captionCheck.caption,
          photos: data.photos,
          hashtags: data.hashtags || [],
          pulse: newPulse,
          checkIn: checkInInput,
          notifyLive: notifyLivePayload,
        });
        setQueuedPulseCount?.(getCombinedPendingCount());
        toast.message("Saved offline! We'll sync it automatically when you're back online.");
      };

      let syncOnline = false;
      if (!isOnline()) {
        queueOfflinePulse();
      } else {
        try {
          syncOnline = await uploadPulseToSupabase(newPulse);
          if (!syncOnline) {
            queueOfflinePulse();
          } else {
            void fetch('/api/push/notify-live', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(session?.access_token
                  ? { Authorization: `Bearer ${session.access_token}` }
                  : {}),
              },
              body: JSON.stringify(notifyLivePayload),
            }).catch(() => undefined);
          }
        } catch (err) {
          const limit = pulseRateLimitFromUnknown(err);
          if (limit) {
            setPulses(current => (current ?? []).filter(p => p.id !== newPulse.id));
            queryClient.setQueryData(['pulses'], (current: Pulse[] | undefined) =>
              (current ?? []).filter(p => p.id !== newPulse.id)
            );
            toast.error(limit);
            return { error: limit };
          }
          queueOfflinePulse();
        }
      }

      if (USE_SUPABASE_BACKEND && syncOnline) {
        try {
          await CheckInData.createCheckIn(checkInInput);
        } catch (err) {
          console.warn('[pulse] check-in persist failed', err);
        }
      }

      if (syncOnline) {
        setPulses(current => {
          if (!current) return [];
          return current.map(p =>
            p.id === newPulse.id ? { ...p, isPending: false, uploadError: false } : p
          );
        });
        queryClient.setQueryData(['pulses'], (current: Pulse[] | undefined) => {
          if (!current) return [];
          return current.map(p =>
            p.id === newPulse.id ? { ...p, isPending: false, uploadError: false } : p
          );
        });
      }

      const updatedVenuePulses = [...(pulses || []), newPulse].filter(
        p => p.venueId === venueForPulse.id
      );
      const newScore = calculatePulseScore(updatedVenuePulses);

      if (notificationSettings?.friendPulses && currentUser.friends.length > 0) {
        setNotifications(current => {
          const n = {
            id: `notif-${Date.now()}`,
            type: 'friend_pulse' as const,
            userId: currentUser.id,
            pulseId: newPulse.id,
            venueId: venueForPulse.id,
            createdAt: now.toISOString(),
            read: false,
          };
          return current ? [n, ...current] : [n];
        });
      }

      if ((previousScore < 50 && newScore >= 50) || (previousScore < 75 && newScore >= 75)) {
        const thresholdLabel = newScore >= 75 ? 'Electric ⚡' : 'Buzzing 🔥';
        setNotifications(current => {
          const n = {
            id: `notif-impact-${Date.now()}`,
            type: 'impact' as const,
            userId: currentUser.id,
            pulseId: newPulse.id,
            venueId: venueForPulse.id,
            energyThreshold: (newScore >= 75 ? 'electric' : 'buzzing') as 'electric' | 'buzzing',
            createdAt: now.toISOString(),
            read: false,
          };
          return current ? [n, ...current] : [n];
        });
        toast.success('You moved the needle!', {
          description: `Your pulse pushed ${venueForPulse.name} into ${thresholdLabel}`,
          duration: 5000,
        });
      }

      // Wave notification
      if (previousScore - newScore >= 15 && previousScore >= 50 && venues) {
        const altVenue = venues
          .filter(v => v.id !== venueForPulse.id && v.pulseScore >= 50)
          .sort((a, b) => b.pulseScore - a.pulseScore)[0];
        if (altVenue) {
          setNotifications(current => {
            const n = {
              id: `notif-wave-${Date.now()}`,
              type: 'wave' as const,
              userId: currentUser.id,
              venueId: venueForPulse.id,
              recommendedVenueId: altVenue.id,
              createdAt: now.toISOString(),
              read: false,
            };
            return current ? [n, ...current] : [n];
          });
        }
      }

      setCreateDialogOpen(false);
    },
    [
      crewCheckIns,
      currentUser,
      isPlaceholder,
      navigate,
      notificationSettings?.friendPulses,
      pulses,
      session,
      setCreateDialogOpen,
      setQueuedPulseCount,
      setVenueForPulse,
      setHashtags,
      setNotifications,
      setPulses,
      setStories,
      setVenues,
      updateProfile,
      userLocation,
      venueForPulse,
      venues,
    ]
  );

  const handleReaction = useCallback(
    (pulseId: string, type: 'fire' | 'eyes' | 'skull' | 'lightning') => {
      if (!currentUser) return;
      const rateCheck = checkUserRateLimit(currentUser.id, 'reaction');
      if (!rateCheck.allowed) return;
      trackEvent({ type: 'pulse_reaction', timestamp: Date.now(), pulseId, reactionType: type });
      if (navigator.vibrate) navigator.vibrate([10]);
      setPulses(current => {
        if (!current) return [];
        const next = current.map(p => {
          if (p.id !== pulseId) return p;
          const reactions = p.reactions[type];
          const hasReacted = reactions.includes(currentUser.id);
          return {
            ...p,
            reactions: {
              ...p.reactions,
              [type]: hasReacted
                ? reactions.filter(id => id !== currentUser.id)
                : [...reactions, currentUser.id],
            },
          };
        });
        queryClient.setQueryData(['pulses'], next);
        return next;
      });

      if (hasSupabaseConfig) {
        void togglePulseReactionInSupabase(pulseId, type)
          .then(reactions => {
            if (!reactions) return;
            setPulses(current => {
              if (!current) return [];
              const next = current.map(pulse =>
                pulse.id === pulseId ? { ...pulse, reactions } : pulse
              );
              queryClient.setQueryData(['pulses'], next);
              return next;
            });
          })
          .catch(() => {
            toast.error('Could not sync reaction', {
              description: 'Your reaction is saved locally for now.',
            });
          });
      }
    },
    [currentUser, setPulses]
  );

  const handleNotificationClick = useCallback(
    (notification: GroupedNotification) => {
      if (notification.venue) setSelectedVenue(notification.venue);
      const href = inAppNotifyHref(notification);
      if (href) {
        navigate(href);
        return;
      }
      if (
        (notification.type === 'friend_pulse' || notification.type === 'pulse_reaction') &&
        notification.venue
      )
        setSelectedVenue(notification.venue);
      else if (
        (notification.type === 'trending_venue' || notification.type === 'friend_nearby') &&
        notification.venue
      )
        setSelectedVenue(notification.venue);
      setActiveTab('trending');
    },
    [navigate, setActiveTab, setSelectedVenue]
  );

  const handleStoryReact = useCallback((_storyId: string, emoji: string) => {
    toast.success(`Reacted ${emoji}`);
  }, []);

  const handleEventsUpdate = useCallback(
    (updatedEvents: VenueEvent[]) => {
      setEvents(updatedEvents);
      Promise.allSettled(updatedEvents.map(e => postEventToApi(e))).then(results => {
        const failures = results.filter(
          r => r.status === 'rejected' || (r.status === 'fulfilled' && r.value === false)
        ).length;
        if (failures > 0)
          toast.warning(`Saved locally. ${failures} event sync${failures > 1 ? 's' : ''} pending.`);
      });
    },
    [setEvents]
  );

  const handleTabChange = useCallback(
    (tab: TabId) => {
      setActiveTab(tab);
      if (navigator.vibrate) navigator.vibrate([15]);
      const labels: Record<TabId, string> = {
        trending: 'Tonight',
        discover: 'Pulse',
        map: 'Map',
        notifications: 'Following',
        profile: 'You',
      };
      announce(`Switched to ${labels[tab]} tab`);
    },
    [setActiveTab]
  );

  const handlePulseReport = useCallback(
    (report: ContentReport) => {
      setContentReports(current => [report, ...(current || [])]);
      toast.success('Report submitted. Thanks for keeping Pulse safe.');
      if (USE_SUPABASE_BACKEND && report.targetType === 'pulse') {
        void PulseData.createPulseReport({
          pulseId: report.targetId,
          reason: report.reason,
          details: report.description,
        }).catch(err => {
          console.warn('[live-review] persist report failed', err);
        });
      }
    },
    [setContentReports]
  );

  const handlePromotionImpression = useCallback(
    (promotionId: string) => {
      setPromotions(current => {
        if (!current) return [];
        return current.map(promo =>
          promo.id !== promotionId || !isPromotionActive(promo) ? promo : recordImpression(promo)
        );
      });
    },
    [setPromotions]
  );

  const handlePromotionClick = useCallback(
    (promotionId: string) => {
      setPromotions(current => {
        if (!current) return [];
        return current.map(promo =>
          promo.id !== promotionId || !isPromotionActive(promo) ? promo : recordClick(promo)
        );
      });
    },
    [setPromotions]
  );

  const handleStartCrewCheckIn = useCallback(
    (venueId: string) => {
      if (!currentUser) return;
      const userCrews = getUserCrews(crews || [], currentUser.id);
      const targetCrew = userCrews.find(crew => crew.memberIds.length > 1);
      if (!targetCrew) {
        toast.error('Create a crew first to check in together');
        return;
      }
      const hasActive = (crewCheckIns || []).some(
        ci => ci.crewId === targetCrew.id && ci.venueId === venueId && ci.status !== 'completed'
      );
      if (hasActive) {
        toast.message(`${targetCrew.name} already has an active check-in here`);
        return;
      }
      const newCheckIn = initiateCrewCheckIn(targetCrew, venueId, currentUser.id, 'buzzing');
      setCrewCheckIns(current => [newCheckIn, ...(current || [])]);
      toast.success(`Crew check-in started for ${targetCrew.name}`);
    },
    [crewCheckIns, crews, currentUser, setCrewCheckIns]
  );

  const handleToggleFavorite = useCallback(
    (venueId: string) => {
      if (!currentUser) return;
      const favorites = currentUser.favoriteVenues || [];
      if (favorites.includes(venueId)) {
        toast.success('Removed from favorites');
        updateProfile({ favoriteVenues: favorites.filter(id => id !== venueId) });
      } else {
        if (favorites.length >= 4) {
          toast.error('Maximum 4 favorites', { description: 'Remove one to add another' });
          return;
        }
        toast.success('Added to favorites');
        updateProfile({ favoriteVenues: [...favorites, venueId] });
      }
    },
    [currentUser, updateProfile]
  );

  const handleToggleFollow = useCallback(
    (venueId: string) => {
      const writeRedirect = getWriteAuthRedirect({
        isPlaceholder,
        hasSession: Boolean(session),
        next: `/venue/${encodeURIComponent(venueId)}`,
      });
      if (writeRedirect) {
        toast.error(WRITE_AUTH_COPY.follow.title, {
          description: WRITE_AUTH_COPY.follow.description,
        });
        navigate(writeRedirect);
        return;
      }
      if (!currentUser) return;
      const followed = currentUser.followedVenues || [];
      const next = nextFollowedVenueIds(followed, venueId);
      if ('error' in next) {
        toast.error(VENUE_FOLLOW_COPY.limitTitle, {
          description: VENUE_FOLLOW_COPY.limitDescription,
        });
        return;
      }
      updateProfile({ followedVenues: next.ids });
      if (USE_SUPABASE_BACKEND) {
        void VenueFollowData.setVenueFollow(venueId, next.didFollow).catch(err => {
          toast.error(err instanceof Error ? err.message : 'Could not update follow');
          updateProfile({ followedVenues: followed });
        });
      }
      if (next.didFollow) {
        toast.success(VENUE_FOLLOW_COPY.followed);
        offerPushNotifyAfter('follow');
      } else {
        toast.success(VENUE_FOLLOW_COPY.unfollowed);
      }
    },
    [currentUser, isPlaceholder, navigate, session, updateProfile]
  );

  const handleHidePulse = useCallback(
    (pulseId: string) => {
      const writeRedirect = getWriteAuthRedirect({
        isPlaceholder,
        hasSession: Boolean(session),
      });
      if (writeRedirect || !currentUser) {
        toast.error(WRITE_AUTH_COPY.create.title, { description: 'Sign in to hide this pulse.' });
        navigate(writeRedirect ?? '/auth');
        return;
      }
      handlePulseReport(createReport(currentUser.id, 'pulse', pulseId, HIDE_PULSE_REASON));
    },
    [currentUser, handlePulseReport, isPlaceholder, navigate, session]
  );

  const handleToggleFriendFollow = useCallback(
    async (userId: string) => {
      const writeRedirect = getWriteAuthRedirect({
        isPlaceholder,
        hasSession: Boolean(session),
      });
      if (writeRedirect) {
        toast.error(FRIEND_FOLLOW_COPY.guest, { description: WRITE_AUTH_COPY.follow.description });
        navigate(writeRedirect);
        return;
      }
      if (!currentUser || currentUser.id === userId) return;
      try {
        const following = (currentUser.friends ?? []).includes(userId);
        if (USE_SUPABASE_BACKEND) {
          if (following) await FollowData.unfollowUser(userId);
          else await FollowData.followUser(userId);
        }
        updateProfile({
          friends: following
            ? (currentUser.friends ?? []).filter(id => id !== userId)
            : [...(currentUser.friends ?? []), userId],
        });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Could not follow');
      }
    },
    [currentUser, isPlaceholder, navigate, session, updateProfile]
  );

  const handleAddFriend = useCallback(
    (userId: string) => {
      if (!currentUser) return;
      trackEvent({ type: 'friend_add', timestamp: Date.now(), method: 'suggestion' });
      if (currentUser.friends.includes(userId)) return;
      void handleToggleFriendFollow(userId);
      toast.success('Following');
      if (navigator.vibrate) navigator.vibrate([30]);
    },
    [currentUser, handleToggleFriendFollow]
  );

  const handlePinMyNight = useCallback(
    async (venueId: string) => {
      const writeRedirect = getWriteAuthRedirect({
        isPlaceholder,
        hasSession: Boolean(session),
        next: `/venue/${encodeURIComponent(venueId)}`,
      });
      if (writeRedirect) {
        toast.error('Sign in to pin My night', { description: WRITE_AUTH_COPY.follow.description });
        navigate(writeRedirect);
        return;
      }
      try {
        await FollowData.pinFollowedVenue(venueId);
        toast.success('My night updated');
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Could not pin room');
      }
    },
    [isPlaceholder, navigate, session]
  );

  const handlePulseReply = useCallback(
    async (pulseId: string, venueId: string) => {
      const writeRedirect = getWriteAuthRedirect({
        isPlaceholder,
        hasSession: Boolean(session),
        next: `/venue/${encodeURIComponent(venueId)}?reply=${encodeURIComponent(pulseId)}`,
      });
      if (writeRedirect) {
        toast.error('Sign in to reply', { description: WRITE_AUTH_COPY.create.description });
        navigate(writeRedirect);
        return;
      }
      try {
        await PulseReplyData.createPulseReply({ pulseId, venueId });
        toast.success('Reply posted');
      } catch (error) {
        const limited = pulseRateLimitFromUnknown(error);
        toast.error(limited ?? (error instanceof Error ? error.message : 'Could not reply'));
      }
    },
    [isPlaceholder, navigate, session]
  );

  const handleSameAgree = useCallback(
    async (pulseId: string, venueId: string) => {
      const writeRedirect = getWriteAuthRedirect({
        isPlaceholder,
        hasSession: Boolean(session),
        next: `/venue/${encodeURIComponent(venueId)}?same=${encodeURIComponent(pulseId)}`,
      });
      if (writeRedirect) {
        toast.error('Sign in to Same', { description: WRITE_AUTH_COPY.create.description });
        navigate(writeRedirect);
        return;
      }
      try {
        const result = await PulseAgreeData.togglePulseAgree(pulseId);
        toast.success(result === 'added' ? 'Same' : 'Same removed');
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Could not Same');
      }
    },
    [isPlaceholder, navigate, session]
  );

  const handleBlockUser = useCallback(
    async (userId: string, venueId?: string) => {
      const writeRedirect = getWriteAuthRedirect({
        isPlaceholder,
        hasSession: Boolean(session),
        next: venueId ? `/venue/${encodeURIComponent(venueId)}` : '/',
      });
      if (writeRedirect) {
        toast.error('Sign in to block this person', {
          description: WRITE_AUTH_COPY.create.description,
        });
        navigate(writeRedirect);
        return;
      }
      try {
        await UserBlockData.blockUser(userId);
        setUserBlocks(current => {
          const next = current ?? [];
          if (next.some(row => row.blockedUserId === userId)) return next;
          return [
            ...next,
            {
              id: `block-${userId}`,
              blockerId: currentUser?.id ?? '',
              blockedUserId: userId,
              createdAt: new Date().toISOString(),
            },
          ];
        });
        toast.success('Blocked — their pulses leave your Tonight');
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Could not block');
      }
    },
    [currentUser?.id, isPlaceholder, navigate, session, setUserBlocks]
  );

  const handleOwnerReplyNotices = useCallback(
    (replies: OwnerReplyNoticeInput[]) => {
      setNotifications(current => mergeOwnerReplyNotices(current ?? [], replies));
    },
    [setNotifications]
  );

  const handleCrewTonight = useCallback(
    async (venueId: string, memberUserIds: string[]) => {
      const writeRedirect = getWriteAuthRedirect({
        isPlaceholder,
        hasSession: Boolean(session),
        next: `/venue/${encodeURIComponent(venueId)}?crew=1`,
      });
      if (writeRedirect) {
        toast.error('Sign in to pick a crew', { description: WRITE_AUTH_COPY.create.description });
        navigate(writeRedirect);
        return;
      }
      try {
        await CrewTonightData.saveCrewTonight({
          venueId,
          memberUserIds,
          followedUserIds: currentUser?.friends ?? [],
        });
        toast.success('Crew tonight saved');
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Could not save crew');
      }
    },
    [currentUser?.friends, isPlaceholder, navigate, session]
  );

  const handleDoorPin = useCallback(
    async (venueId: string, pulseId: string) => {
      const writeRedirect = getWriteAuthRedirect({
        isPlaceholder,
        hasSession: Boolean(session),
        next: `/venue/${encodeURIComponent(venueId)}`,
      });
      if (writeRedirect) {
        toast.error('Sign in to pin from the door', {
          description: WRITE_AUTH_COPY.create.description,
        });
        navigate(writeRedirect);
        return;
      }
      try {
        await DoorPinData.pinVenueDoorPulse({ venueId, pulseId });
        toast.success('Pinned from the door');
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Could not pin');
      }
    },
    [isPlaceholder, navigate, session]
  );

  return useMemo(
    () => ({
      handleCreatePulse,
      handleSubmitPulse,
      handleReaction,
      handleNotificationClick,
      handleAddFriend,
      handleStoryReact,
      handleEventsUpdate,
      handleTabChange,
      handlePulseReport,
      handlePromotionImpression,
      handlePromotionClick,
      handleStartCrewCheckIn,
      handleHidePulse,
      handlePinMyNight,
      handleToggleFavorite,
      handleToggleFollow,
      handleToggleFriendFollow,
      handlePulseReply,
      handleSameAgree,
      handleBlockUser,
      handleCrewTonight,
      handleDoorPin,
      handleOwnerReplyNotices,
    }),
    [
      handleAddFriend,
      handleCreatePulse,
      handleEventsUpdate,
      handleHidePulse,
      handleNotificationClick,
      handlePinMyNight,
      handlePromotionClick,
      handlePromotionImpression,
      handlePulseReport,
      handleReaction,
      handleStartCrewCheckIn,
      handleStoryReact,
      handleSubmitPulse,
      handleTabChange,
      handleToggleFavorite,
      handleToggleFollow,
      handleToggleFriendFollow,
      handlePulseReply,
      handleSameAgree,
      handleBlockUser,
      handleCrewTonight,
      handleDoorPin,
      handleOwnerReplyNotices,
    ]
  );
}
