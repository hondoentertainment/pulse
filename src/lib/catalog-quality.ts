/**
 * Catalog quality helpers — neighborhood labels, curated vs OSM soft-dedupe,
 * and hide obviously bad pins from Tonight ranking.
 *
 * Prefer filtering in UI / ranking over mass prod mutations.
 */

import type { Venue } from './types.js';
import { calculateDistance } from './pulse-engine.js';
import { isCuratedVenue } from './map-filters.js';

export const BAD_PIN_MIN_LAT = 47.4;
export const BAD_PIN_MAX_LAT = 47.8;
export const BAD_PIN_MIN_LNG = -122.5;
export const BAD_PIN_MAX_LNG = -122.2;
export const OSM_DEDUPE_MILES = 0.04;

const GENERIC_NAMES = new Set([
  'bar',
  'pub',
  'club',
  'nightclub',
  'restaurant',
  'venue',
  'unnamed',
]);

const CHAIN_NAME =
  /\b(applebee'?s|olive garden|chili'?s|ihop|denny'?s|buffalo wild wings|tgi friday'?s?|outback steakhouse|red lobster|applebee)\b/i;

const NON_NIGHTLIFE_NAME =
  /\b(museum|aquarium|zoo|library|church|hospital|diner|pizza|fitness|yoga|pilates)\b/i;
const DANCE_SCHOOL_NAME =
  /\b(dance school|school of dance|dance academy|dance studios?|dancing school|dance cent(?:er|re)|dancer'?s studio|dance conservatory|flamenco conservatory|conservatory of flamenco|academia de arte|dance company|dance project|dance directions|dance makers|dance with me|northwest dance|art of dance|vip dance|k&r dance|performing arts studio|performance arts studio|hula studio|studio of movemint|studio gaga|kast academy|balance dance|ballet)\b/i;
const NIGHTLIFE_EXCEPTION =
  /\b(bar|saloon|pub|club|theatre|theater|ballroom|lounge|brewery|brewing|beer|disco|nightclub)\b/i;
const DANCE_HALL_EXCEPTION =
  /\b(bar|saloon|pub|club|ballroom|lounge|brewery|brewing|beer|disco|nightclub|dancehall|dance hall|emporium|cabaret)\b/i;
const NIGHTCLUB_DANCE_SCHOOL = /\b(dance|dancing|ballet|flamenco|academy)\b/i;
const NON_NIGHTLIFE_CATEGORY = /^(restaurant|museum|aquarium|zoo|library)$/i;

export function hasValidSeattleCoords(venue: Pick<Venue, 'location'>): boolean {
  const lat = venue.location?.lat;
  const lng = venue.location?.lng;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat === 0 && lng === 0) return false;
  return (
    lat >= BAD_PIN_MIN_LAT &&
    lat <= BAD_PIN_MAX_LAT &&
    lng >= BAD_PIN_MIN_LNG &&
    lng <= BAD_PIN_MAX_LNG
  );
}

const COAST_CITY_BOXES: Record<
  string,
  { minLat: number; maxLat: number; minLng: number; maxLng: number }
> = {
  seattle: {
    minLat: BAD_PIN_MIN_LAT,
    maxLat: BAD_PIN_MAX_LAT,
    minLng: BAD_PIN_MIN_LNG,
    maxLng: BAD_PIN_MAX_LNG,
  },
  portland: { minLat: 45.47, maxLat: 45.6, minLng: -122.75, maxLng: -122.55 },
  'san francisco': { minLat: 37.73, maxLat: 37.84, minLng: -122.53, maxLng: -122.38 },
};

/** Seattle bbox when the row has no city. Portland and San Francisco use their own boxes. */
export function hasValidCatalogCoords(
  venue: Pick<Venue, 'location'> & { city?: string | null }
): boolean {
  const lat = venue.location?.lat;
  const lng = venue.location?.lng;
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat === 0 && lng === 0) return false;
  const city = (venue.city ?? '').trim().toLowerCase();
  const box = city ? COAST_CITY_BOXES[city] : undefined;
  if (box) {
    return lat >= box.minLat && lat <= box.maxLat && lng >= box.minLng && lng <= box.maxLng;
  }
  if (!city) return hasValidSeattleCoords(venue);
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

export function isGenericVenueName(name: string | undefined): boolean {
  const normalized = (name ?? '').trim().toLowerCase();
  if (!normalized) return true;
  return GENERIC_NAMES.has(normalized);
}

export function inventoryLabel(
  venue: Pick<Venue, 'inventorySource' | 'seeded'> & { city?: string | null }
): string {
  const city = (venue.city ?? '').trim().toLowerCase();
  const curated = isCuratedVenue(venue);
  if (city === 'portland') return curated ? 'Curated Portland' : 'All Portland';
  if (city === 'san francisco') return curated ? 'Curated San Francisco' : 'All San Francisco';
  return curated ? 'Launch 33' : 'All Seattle';
}

export function catalogQualityLine(
  venue: Pick<Venue, 'neighborhood' | 'city' | 'inventorySource' | 'seeded'>
): string | null {
  const hood = neighborhoodTag(venue);
  const source = inventoryLabel(venue);
  return [hood, source].filter(Boolean).join(' · ') || null;
}

export function neighborhoodTag(venue: Pick<Venue, 'neighborhood' | 'city'>): string | null {
  const hood = venue.neighborhood?.trim();
  if (hood) return hood;
  const city = venue.city?.trim();
  return city || null;
}

export function isNightlifeLeftover(venue: Pick<Venue, 'name' | 'category'>): boolean {
  const name = (venue.name ?? '').trim();
  const category = (venue.category ?? '').trim();
  if (CHAIN_NAME.test(name)) return true;
  if (NON_NIGHTLIFE_CATEGORY.test(category) && !NIGHTLIFE_EXCEPTION.test(name)) return true;
  if (NON_NIGHTLIFE_NAME.test(name) && !NIGHTLIFE_EXCEPTION.test(name)) return true;
  if (DANCE_SCHOOL_NAME.test(name) && !DANCE_HALL_EXCEPTION.test(name)) return true;
  if (
    /^nightclub$/i.test(category) &&
    NIGHTCLUB_DANCE_SCHOOL.test(name) &&
    !DANCE_HALL_EXCEPTION.test(name)
  )
    return true;
  return false;
}

/** Hand-picked Launch rooms stay rankable even when tagged Restaurant. */
export function isHandPickedLaunchRoom(
  venue: Pick<Venue, 'id'> & { catalogSlug?: string }
): boolean {
  const keys = [venue.id, venue.catalogSlug ?? ''];
  return keys.some(
    key =>
      key.startsWith('venue-') ||
      key.startsWith('sea-') ||
      key.startsWith('pdx-') ||
      key.startsWith('sf-') ||
      key.startsWith('a0000000-0000-4000-8000-') ||
      key.startsWith('c0000000-0000-4000-8000-') ||
      key.startsWith('d0000000-0000-4000-8000-') ||
      key.startsWith('e0000000-0000-4000-8000-')
  );
}

export function isObviouslyBadPin(venue: Venue): boolean {
  if (!hasValidCatalogCoords(venue)) return true;
  if (isGenericVenueName(venue.name)) return true;
  if (isNightlifeLeftover(venue) && !isHandPickedLaunchRoom(venue)) return true;
  return false;
}

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function isSoftDuplicateOfCurated(
  venue: Venue,
  curated: Venue[],
  maxMiles: number = OSM_DEDUPE_MILES
): boolean {
  if (isCuratedVenue(venue)) return false;
  const name = normalizeName(venue.name);
  if (!name) return false;
  return curated.some(seed => {
    const seedName = normalizeName(seed.name);
    if (!seedName) return false;
    const closeName = name === seedName || name.includes(seedName) || seedName.includes(name);
    if (!closeName) return false;
    const miles = calculateDistance(
      venue.location.lat,
      venue.location.lng,
      seed.location.lat,
      seed.location.lng
    );
    return miles <= maxMiles;
  });
}

export function isSoftDuplicateName(
  venue: Venue,
  kept: Venue[],
  maxMiles: number = OSM_DEDUPE_MILES
): boolean {
  const name = normalizeName(venue.name);
  if (!name) return false;
  return kept.some(other => {
    if (other.id === venue.id) return false;
    const otherName = normalizeName(other.name);
    if (!otherName) return false;
    const closeName = name === otherName || name.includes(otherName) || otherName.includes(name);
    if (!closeName) return false;
    return (
      calculateDistance(
        venue.location.lat,
        venue.location.lng,
        other.location.lat,
        other.location.lng
      ) <= maxMiles
    );
  });
}

export function filterTonightCatalog(venues: Venue[]): Venue[] {
  const curated = venues.filter(venue => isCuratedVenue(venue) && hasValidCatalogCoords(venue));
  const kept: Venue[] = [];
  for (const venue of venues) {
    if (isObviouslyBadPin(venue)) continue;
    if (isSoftDuplicateOfCurated(venue, curated)) continue;
    if (isSoftDuplicateName(venue, kept)) continue;
    kept.push(venue);
  }
  return kept;
}

export interface CatalogQualityReport {
  total: number;
  rankable: number;
  hiddenBadPins: number;
  hiddenOsmDupes: number;
  missingNeighborhood: number;
}

export function reportCatalogQuality(venues: Venue[]): CatalogQualityReport {
  const curated = venues.filter(venue => isCuratedVenue(venue) && hasValidCatalogCoords(venue));
  let hiddenBadPins = 0;
  let hiddenOsmDupes = 0;
  let missingNeighborhood = 0;
  for (const venue of venues) {
    if (isObviouslyBadPin(venue)) {
      hiddenBadPins += 1;
      continue;
    }
    if (isSoftDuplicateOfCurated(venue, curated)) hiddenOsmDupes += 1;
    if (!neighborhoodTag(venue)) missingNeighborhood += 1;
  }
  return {
    total: venues.length,
    rankable: filterTonightCatalog(venues).length,
    hiddenBadPins,
    hiddenOsmDupes,
    missingNeighborhood,
  };
}
