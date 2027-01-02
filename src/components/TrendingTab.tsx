import { useEffect, useMemo, useRef } from 'react';
import { Venue, PulseWithUser, User } from '@/lib/types';
import { Favorites } from '@/components/Favorites';
import { MySpotsFeed } from '@/components/MySpotsFeed';
import { VenueReel } from '@/components/VenueReel';
import { HomeSocialFeed } from '@/components/HomeSocialFeed';
import { Separator } from '@/components/ui/separator';
import { Button } from '@/components/ui/button';
import { Star, Scales } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';
import { getTrendingSections } from '@/lib/venue-trending';
import { getRecommendations } from '@/lib/venue-recommendations';
import { getDayType, getPeakCategories, getTimeOfDay } from '@/lib/time-contextual-scoring';
import { getSmartVenueSort } from '@/lib/contextual-intelligence';
import { PromotedVenue, isPromotionActive, sortWithPromotions } from '@/lib/promoted-discoveries';
import type { Pulse } from '@/lib/types';
import type { ContentReport } from '@/lib/content-moderation';
import { useLivePulsesInfinite } from '@/hooks/api/use-pulses';
import { hasSupabaseEnv } from '@/lib/data';
import { getLaunchedMarketsFromEnv, isGeoGateEnabled } from '@/lib/geo-launch';
import { GeoLaunchGate } from '@/components/GeoLaunchGate';

interface TrendingTabProps {
  venues: Venue[];
  pulses: Pulse[];
  pulsesWithUsers: PulseWithUser[];
  favoriteVenues: Venue[];
  followedVenues: Venue[];
  userLocation: { lat: number; lng: number } | null;
  unitSystem: 'imperial' | 'metric';
  currentUser: User;
  allUsers: User[];
  trendingSubTab: 'trending' | 'my-spots';
  promotions?: PromotedVenue[];
  onPromotionImpression?: (promotionId: string) => void;
  onPromotionClick?: (promotionId: string) => void;
  onSubTabChange: (tab: 'trending' | 'my-spots') => void;
  onVenueClick: (venue: Venue) => void;
  onToggleFavorite: (venueId: string) => void;
  onToggleFollow: (venueId: string) => void;
  onReaction: (pulseId: string, type: 'fire' | 'eyes' | 'skull' | 'lightning') => void;
  onReportPulse?: (report: ContentReport) => void;
  isFavorite: (venueId: string) => boolean;
  isFollowed: (venueId: string) => boolean;
  onCompareVenues?: (venueIds: string[]) => void;
}

export function TrendingTab({
  venues,
  pulses,
  pulsesWithUsers,
  favoriteVenues,
  followedVenues,
  userLocation,
  unitSystem,
  currentUser,
  allUsers,
  trendingSubTab,
  onSubTabChange,
  onVenueClick,
  onToggleFavorite,
  onToggleFollow,
  onReaction,
  onReportPulse,
  isFavorite,
  isFollowed,
  promotions,
  onPromotionImpression,
  onPromotionClick,
  onCompareVenues,
}: TrendingTabProps) {
  const activePromotions = (promotions || []).filter(isPromotionActive);
  const seenPromotionImpressions = useRef<Set<string>>(new Set());

  const livePulsesQuery = useLivePulsesInfinite(40);

  const activityPulses = useMemo(() => {
    if (!hasSupabaseEnv()) return pulses;
    if (!livePulsesQuery.isFetched) return pulses;
    return livePulsesQuery.data?.pages.flatMap(p => p.items) ?? pulses;
  }, [pulses, livePulsesQuery.isFetched, livePulsesQuery.data]);

  const liveFeedLoadMore = hasSupabaseEnv()
    ? {
        onLoadMore: () => {
          void livePulsesQuery.fetchNextPage();
        },
        hasMore: Boolean(livePulsesQuery.hasNextPage),
        loadingMore: livePulsesQuery.isFetchingNextPage,
      }
    : null;
  const recommended = useMemo(() => {
    const base = getRecommendations(currentUser, venues, pulses, userLocation ?? undefined);
    if (base.length === 0 || activePromotions.length === 0) return base;

    const promotedIds = new Set(activePromotions.map(promo => promo.venueId));
    const orderedVenues = sortWithPromotions(
      base.map(item => item.venue),
      promotedIds
    );
    const byVenueId = new Map(base.map(item => [item.venue.id, item]));
    return orderedVenues
      .map(venue => byVenueId.get(venue.id))
      .filter((item): item is NonNullable<typeof item> => !!item);
  }, [activePromotions, currentUser, pulses, userLocation, venues]);

  const topVenueIdsForCompare = useMemo(() => {
    const now = new Date();
    const smartSorted = getSmartVenueSort(venues, currentUser, getTimeOfDay(now), getDayType(now));
    return smartSorted.slice(0, 3).map(venue => venue.id);
  }, [currentUser, venues]);
  const trendingSections = useMemo(() => getTrendingSections(venues, pulses), [venues, pulses]);

  useEffect(() => {
    for (const promotion of activePromotions.slice(0, 2)) {
      if (seenPromotionImpressions.current.has(promotion.id)) continue;
      seenPromotionImpressions.current.add(promotion.id);
      onPromotionImpression?.(promotion.id);
    }
  }, [activePromotions, onPromotionImpression]);

  const launchedMarkets = getLaunchedMarketsFromEnv();

  return (
    <main id="tonight-feed" aria-labelledby="tonight-heading">
      <div className="max-w-2xl mx-auto px-4 pt-4 space-y-3">
        <div>
          <h1 id="tonight-heading" className="text-[28px] font-bold tracking-tight">
            Tonight
          </h1>
          <p className="text-sm text-muted-foreground">Just popped · Gaining · Hot now</p>
        </div>
        {isGeoGateEnabled(launchedMarkets) && (
          <GeoLaunchGate markets={launchedMarkets} venueCount={venues.length} />
        )}
        <div
          role="tablist"
          aria-label="Tonight views"
          className="flex border-b border-border"
          onKeyDown={event => {
            const tabs = ['trending', 'my-spots'] as const;
            const index = tabs.indexOf(trendingSubTab);
            let next: (typeof tabs)[number];
            if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
              event.preventDefault();
              next =
                event.key === 'ArrowRight'
                  ? tabs[(index + 1) % tabs.length]
                  : tabs[(index - 1 + tabs.length) % tabs.length];
            } else if (event.key === 'Home') {
              event.preventDefault();
              next = 'trending';
            } else if (event.key === 'End') {
              event.preventDefault();
              next = 'my-spots';
            } else {
              return;
            }
            onSubTabChange(next);
            const nextId = next === 'trending' ? 'tonight-tab' : 'my-spots-tab';
            requestAnimationFrame(() => document.getElementById(nextId)?.focus());
          }}
        >
          <button
            type="button"
            role="tab"
            id="tonight-tab"
            aria-selected={trendingSubTab === 'trending'}
            aria-controls="tonight-panel"
            tabIndex={trendingSubTab === 'trending' ? 0 : -1}
            onClick={() => onSubTabChange('trending')}
            className={cn(
              'relative flex-1 min-h-11 px-2 text-[15px] font-semibold touch-manipulation',
              trendingSubTab === 'trending'
                ? 'text-foreground'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            Tonight
            {trendingSubTab === 'trending' && (
              <span
                aria-hidden
                className="absolute inset-x-6 bottom-0 h-[3px] rounded-full bg-primary"
              />
            )}
          </button>
          <button
            type="button"
            role="tab"
            id="my-spots-tab"
            aria-selected={trendingSubTab === 'my-spots'}
            aria-controls="my-spots-panel"
            tabIndex={trendingSubTab === 'my-spots' ? 0 : -1}
            onClick={() => onSubTabChange('my-spots')}
            className={cn(
              'relative flex-1 min-h-11 px-2 text-[15px] font-semibold touch-manipulation',
              trendingSubTab === 'my-spots'
                ? 'text-foreground'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            My Spots
            {trendingSubTab === 'my-spots' && (
              <span
                aria-hidden
                className="absolute inset-x-6 bottom-0 h-[3px] rounded-full bg-primary"
              />
            )}
            {followedVenues.length > 0 && trendingSubTab !== 'my-spots' && (
              <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 bg-accent text-accent-foreground rounded-full flex items-center justify-center text-[10px] font-bold">
                {followedVenues.length} followed
              </span>
            )}
          </button>
        </div>
      </div>

      {trendingSubTab === 'trending' && (
        <div id="tonight-panel" role="tabpanel" aria-labelledby="tonight-tab" tabIndex={0}>
          <VenueReel venues={venues} pulses={pulses} onVenueClick={onVenueClick} />

          {onCompareVenues && (
            <div className="max-w-2xl mx-auto px-4 pt-4 space-y-2">
              <Button
                variant="outline"
                size="sm"
                className="w-full border-primary/20 text-primary hover:bg-primary/10"
                onClick={() => {
                  onCompareVenues(topVenueIdsForCompare);
                }}
              >
                <Scales size={16} className="mr-2" />
                Compare Top Venues
              </Button>
              <p className="text-center text-xs text-muted-foreground">
                Side-by-side pulse, line, and live-intel context before you head out.
              </p>
            </div>
          )}

          {venues.length === 0 && (
            <div className="max-w-2xl mx-auto px-4 pt-4">
              <div className="rounded-2xl border border-border bg-card/70 p-6 text-center">
                <p className="font-semibold">No venue listings available here yet</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Choose another city or check back later.
                </p>
              </div>
            </div>
          )}

          <div className="max-w-2xl mx-auto px-4 pt-6 pb-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Star size={20} weight="fill" className="text-accent" />
                  <h2 className="text-xl font-bold">Your saved spots</h2>
                </div>
                {favoriteVenues.length > 0 && (
                  <span className="rounded-full bg-accent/10 px-2 py-1 text-xs text-accent">
                    {favoriteVenues.length} saved
                  </span>
                )}
              </div>
              <Favorites
                favoriteVenues={favoriteVenues}
                userLocation={userLocation}
                unitSystem={unitSystem}
                onVenueClick={onVenueClick}
                onToggleFavorite={onToggleFavorite}
              />
            </div>
            <Separator className="mt-6" />
          </div>

          {(() => {
            const peakCats = getPeakCategories();
            if (peakCats.length === 0) return null;
            return (
              <div className="max-w-2xl mx-auto px-4 pt-4 pb-2">
                <p className="text-xs text-muted-foreground">
                  Peak right now: {peakCats.join(' · ')}
                </p>
              </div>
            );
          })()}

          <HomeSocialFeed
            recommendations={recommended}
            sections={trendingSections}
            venues={venues}
            pulses={pulses}
            activityPulses={activityPulses}
            onLoadMoreActivityPulses={liveFeedLoadMore?.onLoadMore}
            hasMoreActivityPulses={liveFeedLoadMore?.hasMore}
            isLoadingMoreActivityPulses={liveFeedLoadMore?.loadingMore}
            currentUser={currentUser}
            allUsers={allUsers}
            userLocation={userLocation}
            promotions={activePromotions}
            onVenueClick={onVenueClick}
            onPromotionClick={onPromotionClick}
            isFavorite={isFavorite}
            onToggleFavorite={onToggleFavorite}
            isFollowed={isFollowed}
            onToggleFollow={onToggleFollow}
          />
        </div>
      )}

      {trendingSubTab === 'my-spots' && (
        <div id="my-spots-panel" role="tabpanel" aria-labelledby="my-spots-tab" tabIndex={0}>
          <MySpotsFeed
            followedVenues={followedVenues}
            pulses={pulsesWithUsers}
            userLocation={userLocation}
            unitSystem={unitSystem}
            currentUserId={currentUser.id}
            onVenueClick={onVenueClick}
            onToggleFollow={onToggleFollow}
            onReaction={onReaction}
            onReport={onReportPulse}
          />
        </div>
      )}
    </main>
  );
}
