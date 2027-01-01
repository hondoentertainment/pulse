/**
 * Fill missing street addresses and parseable OSM hours onto existing national IDs.
 * Does not invent hours, events, or live energy. Does not change venue IDs.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseOsmHours } from './osm-hours.mjs'
import {
  formatDomesticAddress,
  haversineM,
  isDomesticCoord,
} from './national-osm-geo.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CACHE_DIR = resolve(ROOT, 'supabase/seeds/osm-national')
const CITY_DIR = resolve(ROOT, 'src/lib/national-directory')
const DIRECTORY_PATH = resolve(ROOT, 'src/lib/national-venues.json')
const MIGRATION_FLAG_INDEX = process.argv.indexOf('--write-migration')
const WRITE_MIGRATION_PATH = MIGRATION_FLAG_INDEX >= 0 && process.argv[MIGRATION_FLAG_INDEX + 1]
  ? resolve(ROOT, process.argv[MIGRATION_FLAG_INDEX + 1])
  : null
const CITIES_PATH = resolve(ROOT, 'src/lib/us-cities.ts')

const citiesSource = readFileSync(CITIES_PATH, 'utf8')
const CITIES = [...citiesSource.matchAll(/\{"key": "([^"]+)", "city": "([^"]+)", "state": "([^"]+)", "lat": ([0-9.-]+), "lng": ([0-9.-]+)/g)]
  .map((match) => ({
    key: match[1],
    city: match[2],
    state: match[3],
    lat: Number(match[4]),
    lng: Number(match[5]),
  }))

function normalizeName(value) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/['’]/g, '')
    .replace(/^the\s+/, '')
    .replace(/\b(company|co|incorporated|inc|llc|ltd)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function addressFor(tags, city, coords = null) {
  return formatDomesticAddress(tags, city, {
    cities: CITIES,
    coords,
    allowCityOnlyFallback: false,
  })
}

function hasStreet(address) {
  return /\d/.test(String(address ?? ''))
}

function sqlEscape(value) {
  return String(value).replace(/'/g, "''")
}

const next = []
const summary = []
const addressUpdates = []
const hourUpdates = []

for (const city of CITIES) {
  if (city.key === 'seattle') continue
  const catalogPath = resolve(CITY_DIR, `${city.key}.json`)
  const dumpPath = resolve(CACHE_DIR, `${city.key}.json`)
  if (!existsSync(catalogPath)) continue
  const rows = JSON.parse(readFileSync(catalogPath, 'utf8'))
  const dump = existsSync(dumpPath) ? JSON.parse(readFileSync(dumpPath, 'utf8')) : { elements: [] }
  const osm = []
  for (const element of dump.elements ?? []) {
    const tags = element.tags ?? {}
    const name = String(tags.name ?? '').trim()
    const lat = element.lat ?? element.center?.lat
    const lng = element.lon ?? element.center?.lon
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) continue
    if (!isDomesticCoord(lat, lng, city.key)) continue
    osm.push({
      name,
      nameKey: normalizeName(name),
      lat,
      lng,
      address: addressFor(tags, city, { lat, lng }),
      hours: parseOsmHours(tags.opening_hours),
    })
  }

  let filledAddress = 0
  let filledHours = 0
  for (const row of rows) {
    const nameKey = normalizeName(row[2])
    const match = osm
      .filter((item) => {
        const closeName = item.nameKey === nameKey || item.nameKey.includes(nameKey) || nameKey.includes(item.nameKey)
        return closeName && haversineM(row[4], row[5], item.lat, item.lng) <= 250
      })
      .sort((a, b) => haversineM(row[4], row[5], a.lat, a.lng) - haversineM(row[4], row[5], b.lat, b.lng))[0]
    if (match?.address && !hasStreet(row[3])) {
      row[3] = match.address
      filledAddress += 1
    }
    if (match?.hours && !row[7]) {
      row[7] = match.hours
      filledHours += 1
    }
  }
  writeFileSync(catalogPath, JSON.stringify(rows) + '\n')
  next.push(...rows)
  for (const row of rows) {
    if (hasStreet(row[3])) addressUpdates.push(row)
    if (row[7]) hourUpdates.push(row)
  }
  summary.push({ city: city.key, rows: rows.length, filledAddress, filledHours })
}

writeFileSync(DIRECTORY_PATH, JSON.stringify(next) + '\n')

const lines = [
  '-- Enrich existing national directory rows with OSM street addresses and parseable hours.',
  '-- Existing IDs stay. No live energy, events, or door status is seeded.',
  '',
]
for (const row of addressUpdates) {
  lines.push(
    `UPDATE public.venues SET location_address = '${sqlEscape(row[3])}' WHERE id = '${sqlEscape(row[1])}' AND (location_address IS NULL OR location_address !~ '[0-9]');`,
  )
}
for (const row of hourUpdates) {
  lines.push(
    `UPDATE public.venues SET hours = '${sqlEscape(JSON.stringify(row[7]))}'::jsonb WHERE id = '${sqlEscape(row[1])}' AND (hours IS NULL OR hours = '{}'::jsonb);`,
  )
}
if (WRITE_MIGRATION_PATH) {
  writeFileSync(WRITE_MIGRATION_PATH, lines.join('\n') + '\n')
}
console.table(summary)
console.log(`Filled ${addressUpdates.length} addresses and ${hourUpdates.length} hour rows`)
console.log(`Wrote ${readdirSync(CITY_DIR).length} city files`)
