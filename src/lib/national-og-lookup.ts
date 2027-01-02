import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { US_CITIES } from './us-cities.js';

type NationalVenueRow = [string, string, string, string, number, number, string, unknown?];

let cached: NationalVenueRow[] | null = null;

function directory(): NationalVenueRow[] {
  if (cached) return cached;
  const here = dirname(fileURLToPath(import.meta.url));
  const path = [
    join(here, 'national-venues.json'),
    join(process.cwd(), 'src/lib/national-venues.json'),
  ].find(candidate => existsSync(candidate));
  if (!path) throw new Error('national-venues.json is missing');
  cached = JSON.parse(readFileSync(path, 'utf8')) as NationalVenueRow[];
  return cached;
}

export function lookupNationalOgVenue(
  venueId: string
): { name: string; city: string; category: string } | null {
  const row = directory().find(item => item[1] === venueId);
  if (!row) return null;
  const market = US_CITIES.find(city => city.key === row[0]);
  return {
    name: row[2],
    city: market?.city ?? row[0],
    category: row[6],
  };
}
