/**
 * Fill missing street addresses and parseable OSM hours onto existing national IDs.
 * Does not invent hours, events, or live energy. Does not change venue IDs.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseOsmHours } from './osm-hours.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CACHE_DIR = resolve(ROOT, 'supabase/seeds/osm-national')
const CITY_DIR = resolve(ROOT, 'src/lib/national-directory')
const DIRECTORY_PATH = resolve(ROOT, 'src/lib/national-venues.json')
const MIGRATIONS_DIR = resolve(ROOT, 'supabase/migrations')
const CITIES_PATH = resolve(ROOT, 'src/lib/us-cities.ts')

const citiesSource = readFileSync(CITIES_PATH, 'utf8')
const CITIES = [...citiesSource.matchAll(/\{"key": "([^"]+)", "city": "([^"]+)", "state": "([^"]+)"/g)]
  .map((match) => ({ key: match[1], city: match[2], state: match[3] }))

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

function haversineM(aLat, aLng, bLat, bLng) {
  const toRad = (deg) => (deg * Math.PI) / 180
  const dLat = toRad(bLat - aLat)
  const dLng = toRad(bLng - aLng)
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2
  return 6371000 * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s))
}

function addressFor(tags, city) {
  const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ').trim()
  const locality = tags['addr:city'] || city.city
  const state = tags['addr:state'] || city.state
  if (street) return `${street}, ${locality}, ${state}`
  const full = String(tags['addr:full'] ?? '').trim()
  if (full && /\d/.test(full)) return full
  return null
}

function hasStreet(address) {
  return /\d/.test(String(address ?? ''))
}

function sqlEscape(value) {
  return String(value).replace(/'/g, "''")
}

function nextMigrationTimestamp() {
  const formatUtc = (date) => [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0'),
    String(date.getUTCHours()).padStart(2, '0'),
    String(date.getUTCMinutes()).padStart(2, '0'),
    String(date.getUTCSeconds()).padStart(2, '0'),
  ].join('')

  const nowTs = formatUtc(new Date())
  let maxExisting = ''
  for (const file of readdirSync(MIGRATIONS_DIR)) {
    const match = file.match(/^(\d{14})_.*\.sql$/)
    if (match && match[1] > maxExisting) maxExisting = match[1]
  }
  if (!maxExisting || nowTs > maxExisting) return nowTs

  const year = Number(maxExisting.slice(0, 4))
  const month = Number(maxExisting.slice(4, 6)) - 1
  const day = Number(maxExisting.slice(6, 8))
  const hour = Number(maxExisting.slice(8, 10))
  const minute = Number(maxExisting.slice(10, 12))
  const second = Number(maxExisting.slice(12, 14))
  return formatUtc(new Date(Date.UTC(year, month, day, hour, minute, second + 1)))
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
    osm.push({
      name,
      nameKey: normalizeName(name),
      lat,
      lng,
      address: addressFor(tags, city),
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
      addressUpdates.push(row)
    }
    if (match?.hours && !row[7]) {
      row[7] = match.hours
      filledHours += 1
      hourUpdates.push(row)
    }
  }
  writeFileSync(catalogPath, JSON.stringify(rows) + '\n')
  next.push(...rows)
  summary.push({ city: city.key, rows: rows.length, filledAddress, filledHours })
}

writeFileSync(DIRECTORY_PATH, JSON.stringify(next) + '\n')

if (addressUpdates.length === 0 && hourUpdates.length === 0) {
  console.log('No new national venue enrichments found; historical migrations untouched.')
} else {
  const lines = [
    '-- Additive enrichment for existing national directory rows with OSM street addresses and parseable hours.',
    '-- Existing IDs, live scores, owner-edited fields, and curated-seed records stay untouched.',
    '-- No live energy, events, or door status is seeded.',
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
  const timestamp = nextMigrationTimestamp()
  const migrationPath = resolve(MIGRATIONS_DIR, `${timestamp}_national_directory_enrich.sql`)
  writeFileSync(migrationPath, lines.join('\n') + '\n')
  console.log(`Wrote additive enrichment migration ${migrationPath}`)
}
console.table(summary)
console.log(`Filled ${addressUpdates.length} new addresses and ${hourUpdates.length} new hour rows`)
console.log(`Wrote ${readdirSync(CITY_DIR).length} city files`)
