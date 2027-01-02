/**
 * iOS WidgetKit data bridge.
 *
 * Writes ONLY venues with real, non-expired live pulses (<= 90 min old) into
 * the shared App Group UserDefaults (`group.com.pulse.nightlife.shared`) via
 * `@capacitor/preferences`. Never invents crowd scores or ratings.
 *
 * Keep schema in sync with `ios/App/PulseWidget/PulseWidget.swift.template`.
 */
import type { Pulse, Venue } from './types';
import { getEnergyLabel } from './pulse-engine';
import { Platform, getPlatformName, isNative } from './platform';
import type { IosWidgetTrendingPayload, IosWidgetVenue } from './platform/types';

export const IOS_WIDGET_TRENDING_KEY = 'widget:trending';
export const IOS_WIDGET_FRESHNESS_MS = 90 * 60 * 1000;

const RATING_WEIGHT: Record<Pulse['energyRating'], number> = {
  dead: 10,
  chill: 35,
  buzzing: 65,
  electric: 90,
};

export function buildIosWidgetTrendingPayload(input: {
  city: string;
  neighborhood?: string;
  venues: Venue[];
  pulses: Pulse[];
  now?: number;
  limit?: number;
}): IosWidgetTrendingPayload {
  const now = input.now ?? Date.now();
  const limit = input.limit ?? 3;
  const cutoff = now - IOS_WIDGET_FRESHNESS_MS;

  const recentByVenue = new Map<string, Pulse[]>();
  for (const pulse of input.pulses) {
    const ts = Date.parse(pulse.createdAt);
    if (!Number.isFinite(ts) || ts < cutoff || ts > now + 60_000) continue;
    const list = recentByVenue.get(pulse.venueId);
    if (list) list.push(pulse);
    else recentByVenue.set(pulse.venueId, [pulse]);
  }

  const ranked: IosWidgetVenue[] = [];
  for (const venue of input.venues) {
    const recent = recentByVenue.get(venue.id);
    if (!recent || recent.length === 0) continue;

    const avg =
      recent.reduce((sum, p) => sum + (RATING_WEIGHT[p.energyRating] ?? 45), 0) / recent.length;
    const score = Math.round(Math.max(0, Math.min(100, avg)));
    const rawLabel = getEnergyLabel(score);
    const label = rawLabel === 'Dead' ? 'Quiet' : rawLabel;

    ranked.push({
      id: venue.id,
      name: venue.name,
      score,
      label,
    });
  }

  ranked.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  return {
    city: input.city.trim() || 'Pulse',
    neighborhood: input.neighborhood?.trim() || input.city.trim() || 'Tonight',
    updatedAt: new Date(now).toISOString(),
    venues: ranked.slice(0, Math.max(0, limit)),
  };
}

export async function syncIosWidgetTrending(payload: IosWidgetTrendingPayload): Promise<boolean> {
  if (!isNative() || getPlatformName() !== 'ios') return false;
  return Platform.preferences.set(IOS_WIDGET_TRENDING_KEY, JSON.stringify(payload));
}
