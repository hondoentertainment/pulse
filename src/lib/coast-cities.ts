// Keep the original market API and saved keys while expanding to the national catalog.
import { US_CITIES } from './us-cities.js';
import { matchesLaunchedMarket, type LaunchedMarket } from './geo-launch.js';
import { resolveTaggedNeighborhoodPage } from './neighborhood-slugs.js';

export const COAST_CITY_KEYS = US_CITIES.map(city => city.key);
export type CoastCityKey = (typeof US_CITIES)[number]['key'];
export interface CoastCity {
  key: CoastCityKey;
  city: string;
  state: string;
  name: string;
  label: string;
  lat: number;
  lng: number;
  timeZone: string;
  rank: number;
  population: number;
  curatedLabel: string;
  allLabel: string;
}

export const DEFAULT_COAST_CITY_KEY: CoastCityKey = 'seattle';

/**
 * Value an operator can put in `VITE_LAUNCHED_CITIES` to open the coast.
 * Empty env stays "no gate" — this string is not the default.
 */
export const COAST_LAUNCH_CITIES_ENV = 'Seattle,WA;Portland,OR;San Francisco,CA';

export const COAST_CITIES: readonly CoastCity[] = US_CITIES.map(city => ({
  ...city,
  name: city.city + ', ' + city.state,
  label: city.city + ',' + city.state,
  curatedLabel: 'Featured',
  allLabel: 'All ' + city.city,
}));
export const US_LAUNCH_CITIES_ENV = COAST_CITIES.map(c => c.label).join(';');

const KEY_ALIASES: Record<string, CoastCityKey> = {
  seattle: 'seattle',
  portland: 'portland',
  'san-francisco': 'san-francisco',
  sanfrancisco: 'san-francisco',
  sf: 'san-francisco',
};

export function coastCityByKey(key: string | null | undefined): CoastCity | null {
  const resolved = aliasCoastCityKey(key);
  if (!resolved) return null;
  return COAST_CITIES.find(city => city.key === resolved) ?? null;
}

export function aliasCoastCityKey(key: string | null | undefined): CoastCityKey | null {
  const normalized = (key ?? '').trim().toLowerCase();
  return (
    COAST_CITIES.find(c => c.key === normalized || c.city.toLowerCase() === normalized)?.key ??
    (Object.prototype.hasOwnProperty.call(KEY_ALIASES, normalized) ? KEY_ALIASES[normalized] : null)
  );
}

/** Empty gate → the complete directory. A set gate keeps only matching markets. */
export function listSelectableCoastCities(markets: readonly LaunchedMarket[]): CoastCity[] {
  if (markets.length === 0) return [...COAST_CITIES];
  return COAST_CITIES.filter(city => matchesLaunchedMarket(city, markets));
}

export function resolveSelectedCoastCity(
  key: string | null | undefined,
  cities: readonly CoastCity[] = COAST_CITIES
): CoastCity {
  const alias = aliasCoastCityKey(key);
  const found = alias ? cities.find(city => city.key === alias) : undefined;
  if (found) return found;
  return cities.find(city => city.key === DEFAULT_COAST_CITY_KEY) ?? cities[0] ?? COAST_CITIES[0];
}

export function coastInventoryLabels(city?: string | null): { curated: string; all: string } {
  const key = (city ?? '').trim().toLowerCase();
  const match = COAST_CITIES.find(entry => entry.city.toLowerCase() === key);
  if (match) return { curated: match.curatedLabel, all: match.allLabel };
  return { curated: 'Featured', all: 'All Seattle' };
}

/** Hood slug → the one coast city that owns it. Unknown slugs stay unresolved. */
export function coastCityKeyForNeighborhoodSlug(
  slug: string | null | undefined
): CoastCityKey | null {
  const page = resolveTaggedNeighborhoodPage(slug ?? '');
  if (!page) return null;
  const city = COAST_CITIES.find(entry => entry.city === page.city);
  return city?.key ?? null;
}
