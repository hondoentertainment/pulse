/**
 * One city catalog at a time.
 * Curated seeds paint first. A larger catalog (Seattle OSM, or a later fill)
 * is merged in but stays out of the first map pass via partitionColdStartCatalog.
 */

import type { CoastCityKey } from './coast-cities';
import { coastCityByKey, COAST_CITIES } from './coast-cities';
import { coastCityKeyForLaunchShareId, findWritableVenue } from './coast-venue-ids';
import { localLaunchVenueIdForShareId } from './seattle-launch-venues';
import { partitionColdStartCatalog } from './cold-start';
import type { Venue } from './types';
import { venueHasHours } from './open-now';
import { hasSupabaseConfig } from './supabase';
import { fetchVenuesForCity, fetchVenuesFromSupabase } from './supabase-api';

export interface CityCatalogLoad {
  key: CoastCityKey;
  venues: Venue[];
  /** Seattle server miss only. Portland/SF curated seeds are the catalog, not a fallback. */
  usedFallback: boolean;
}

export interface CityCatalogDeps {
  hasServer?: boolean;
  loadCurated?: (key: CoastCityKey) => Promise<Venue[]>;
  fetchSeattle?: () => Promise<Venue[] | null>;
  fetchCity?: (city: string, state: string) => Promise<Venue[] | null>;
}

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function sameMarket(venue: Pick<Venue, 'city' | 'state'>, city: string, state: string): boolean {
  return (
    (venue.city ?? '').trim().toLowerCase() === city.trim().toLowerCase() &&
    (venue.state ?? '').trim().toLowerCase() === state.trim().toLowerCase()
  );
}

function countBy(keys: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  return counts;
}

/**
 * Server rows win on name so live scores stay. Curated rooms the server lacks are added.
 * A server row without hours borrows the catalog's, matched by id, or by name when
 * that name is unique on both sides (a chain's branches keep different hours).
 */
export function mergeCuratedWithServer(
  curated: readonly Venue[],
  server: readonly Venue[]
): Venue[] {
  const keyOf = (venue: Venue) =>
    `${normalizeName(venue.name)}|${(venue.city ?? '').toLowerCase()}`;
  const serverNames = countBy(server.map(keyOf));
  const curatedNames = countBy(curated.map(keyOf));
  const curatedById = new Map(curated.map(venue => [venue.id, venue]));
  const curatedByName = new Map(curated.map(venue => [keyOf(venue), venue]));
  const merged = server.map(venue => {
    if (venueHasHours(venue)) return venue;
    const key = keyOf(venue);
    const unique = serverNames.get(key) === 1 && curatedNames.get(key) === 1;
    const hours = (curatedById.get(venue.id) ?? (unique ? curatedByName.get(key) : undefined))
      ?.hours;
    return hours ? { ...venue, hours } : venue;
  });
  return [...merged, ...curated.filter(venue => !serverNames.has(keyOf(venue)))];
}

export function coastCityKeyForVenueId(id: string | null | undefined): CoastCityKey | null {
  const raw = (id ?? '').trim();
  if (!raw) return null;
  const prefix = raw.slice(0, 8);
  if (raw.startsWith('f5')) {
    const market = COAST_CITIES.find(
      c =>
        prefix ===
        'f5' +
          c.key
            .split('')
            .reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) & 0xffffff, 0)
            .toString(16)
            .padStart(6, '0')
    );
    if (market) return market.key;
  }
  const launchCity = coastCityKeyForLaunchShareId(raw);
  if (launchCity) return launchCity;
  if (raw.startsWith('sea-') || raw.startsWith('venue-') || localLaunchVenueIdForShareId(raw))
    return 'seattle';
  return null;
}

export { findWritableVenue };

type NationalVenueRow = [string, string, string, string, number, number, string, Venue['hours']?];

type SeattleOsmRow = [string, string, string, number, number, string, string?, Venue['hours']?];

const nationalDirectoryModules = import.meta.glob('./national-directory/*.json');

function mapNationalRows(key: CoastCityKey, rows: NationalVenueRow[]): Venue[] {
  const city = coastCityByKey(key);
  if (!city) return [];
  return rows
    .filter(row => row[0] === key)
    .map(row => {
      const [, id, name, address, lat, lng, category, hours] = row;
      return {
        id: String(id),
        name: String(name),
        category: String(category),
        city: city.city,
        state: city.state,
        seeded: true,
        inventorySource: 'curated-seed' as const,
        location: { address: String(address), lat: Number(lat), lng: Number(lng) },
        pulseScore: 0,
        ...(hours && typeof hours === 'object' ? { hours } : {}),
      };
    });
}

async function loadNationalDirectory(key: CoastCityKey): Promise<Venue[]> {
  const city = coastCityByKey(key);
  if (!city) return [];
  const loader = nationalDirectoryModules[`./national-directory/${key}.json`];
  if (!loader) return [];
  const mod = (await loader()) as { default: NationalVenueRow[] };
  return mapNationalRows(key, mod.default);
}

async function loadSeattleOsmCatalog(): Promise<Venue[]> {
  const { default: rows } = await import('./seattle-osm-venues.json');
  return (rows as SeattleOsmRow[]).map(row => {
    const [id, name, address, lat, lng, category, neighborhood, hours] = row;
    return {
      id: String(id),
      name: String(name),
      category: String(category),
      city: 'Seattle',
      state: 'WA',
      seeded: true,
      inventorySource: 'osm' as const,
      location: { address: String(address), lat: Number(lat), lng: Number(lng) },
      pulseScore: 0,
      ...(neighborhood ? { neighborhood: String(neighborhood) } : {}),
      ...(hours && typeof hours === 'object' ? { hours } : {}),
    };
  });
}

function mergeLaunchWithDirectory(launch: Venue[], extras: Venue[]): Venue[] {
  const names = new Set(launch.map(venue => normalizeName(venue.name)));
  return [...launch, ...extras.filter(venue => !names.has(normalizeName(venue.name)))];
}

export async function loadCityCuratedCatalog(key: CoastCityKey): Promise<Venue[]> {
  switch (key) {
    case 'seattle': {
      const mod = await import('./seattle-launch-venues');
      return mergeLaunchWithDirectory(mod.getSeattleLaunchVenues(), await loadSeattleOsmCatalog());
    }
    case 'portland': {
      const mod = await import('./portland-launch-venues');
      return mergeLaunchWithDirectory(
        mod.getPortlandLaunchVenues(),
        await loadNationalDirectory(key)
      );
    }
    case 'san-francisco': {
      const mod = await import('./san-francisco-launch-venues');
      return mergeLaunchWithDirectory(
        mod.getSanFranciscoLaunchVenues(),
        await loadNationalDirectory(key)
      );
    }
    default:
      return loadNationalDirectory(key);
  }
}

/**
 * Load one city's rooms. Does not import or query the other cities.
 * Seattle still uses the existing live-intelligence read, then drops any row
 * that is not Seattle. Portland and San Francisco use a city-scoped query
 * and the curated seed when that query is empty.
 */
export async function loadCityCatalog(
  key: CoastCityKey,
  deps: CityCatalogDeps = {}
): Promise<CityCatalogLoad> {
  const city = coastCityByKey(key);
  if (!city) return { key, venues: [], usedFallback: false };

  const loadCurated = deps.loadCurated ?? loadCityCuratedCatalog;
  const curated = await loadCurated(key);
  const hasServer = deps.hasServer ?? hasSupabaseConfig;
  if (!hasServer) return { key, venues: curated, usedFallback: false };

  if (key === 'seattle') {
    const fetchSeattle = deps.fetchSeattle ?? fetchVenuesFromSupabase;
    const server = await fetchSeattle();
    const scoped = (server ?? []).filter(venue => sameMarket(venue, city.city, city.state));
    if (!server || scoped.length === 0) {
      return { key, venues: curated, usedFallback: true };
    }
    return { key, venues: mergeCuratedWithServer(curated, scoped), usedFallback: false };
  }

  const fetchCity = deps.fetchCity ?? fetchVenuesForCity;
  const server = await fetchCity(city.city, city.state);
  const scoped = (server ?? []).filter(venue => sameMarket(venue, city.city, city.state));
  if (scoped.length === 0) return { key, venues: curated, usedFallback: false };
  return { key, venues: mergeCuratedWithServer(curated, scoped), usedFallback: false };
}

export function cityColdStartSplit<T extends Pick<Venue, 'inventorySource' | 'seeded'>>(
  venues: readonly T[]
) {
  return partitionColdStartCatalog(venues);
}
