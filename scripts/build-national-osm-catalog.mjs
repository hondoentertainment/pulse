/**
 * Expand the national nightlife directory from OpenStreetMap.
 * Keeps existing venue IDs. Does not invent names, hours, events, or live energy.
 *
 * Usage:
 *   node scripts/build-national-osm-catalog.mjs
 *   node scripts/build-national-osm-catalog.mjs --skip-fetch
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseOsmHours } from './osm-hours.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SKIP_FETCH = process.argv.includes('--skip-fetch')
const CACHE_DIR = resolve(ROOT, 'supabase/seeds/osm-national')
const DIRECTORY_PATH = resolve(ROOT, 'src/lib/national-venues.json')
const CITY_DIRECTORY_DIR = resolve(ROOT, 'src/lib/national-directory')
const CITIES_PATH = resolve(ROOT, 'src/lib/us-cities.ts')
const MIGRATIONS_DIR = resolve(ROOT, 'supabase/migrations')
const MIGRATION_BATCH_SIZE = 500
const SPARSE_CITY_KEYS = new Set([
  'bakersfield',
  'el-paso',
  'fresno',
  'jacksonville',
  'memphis',
  'virginia-beach',
  'fort-worth',
  'oklahoma-city',
  'tucson',
  'sacramento',
  'albuquerque',
])
const OSM_NS = '8f3c2e10-6a11-5e07-9c4d-0000000000b2'
const PROXIMITY_M = 90
const USER_AGENT = 'PulseNationalVenueImport/1.0 (https://github.com/hondoentertainment/pulse)'
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
]

const citiesSource = readFileSync(CITIES_PATH, 'utf8')
const CITIES = [...citiesSource.matchAll(/\{"key": "([^"]+)", "city": "([^"]+)", "state": "([^"]+)", "lat": ([0-9.-]+), "lng": ([0-9.-]+), "timeZone": "[^"]+", "rank": (\d+), "population": (\d+)\}/g)]
  .map((match) => ({
    key: match[1],
    city: match[2],
    state: match[3],
    lat: Number(match[4]),
    lng: Number(match[5]),
    rank: Number(match[6]),
    population: Number(match[7]),
  }))

if (CITIES.length !== 50) {
  throw new Error(`Expected 50 cities, parsed ${CITIES.length}`)
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
}

function cityPrefix(key) {
  const hash = [...key].reduce((value, char) => (value * 31 + char.charCodeAt(0)) & 0xffffff, 0)
  return 'f5' + hash.toString(16).padStart(6, '0')
}

function uuidv5(name, namespace) {
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex')
  const hash = createHash('sha1').update(ns).update(name).digest()
  hash[6] = (hash[6] & 0x0f) | 0x50
  hash[8] = (hash[8] & 0x3f) | 0x80
  const hex = hash.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

function venueId(cityKey, osmType, osmId) {
  const uuid = uuidv5(`${cityKey}:${osmType}/${osmId}`, OSM_NS)
  return cityPrefix(cityKey) + uuid.slice(8)
}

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

function bboxFor(city) {
  const miles = SPARSE_CITY_KEYS.has(city.key)
    ? 20
    : city.population >= 2_000_000
      ? 14
      : city.population >= 800_000
        ? 11
        : 8
  const dLat = miles / 69
  const dLng = miles / (69 * Math.max(0.2, Math.cos((city.lat * Math.PI) / 180)))
  return `${(city.lat - dLat).toFixed(5)},${(city.lng - dLng).toFixed(5)},${(city.lat + dLat).toFixed(5)},${(city.lng + dLng).toFixed(5)}`
}

function capFor(city) {
  if (city.key === 'portland' || city.key === 'san-francisco') return 280
  if (city.population >= 2_000_000) return 500
  if (city.population >= 800_000) return 280
  return 180
}

function queryFor(city) {
  const bbox = bboxFor(city)
  return `
[out:json][timeout:180];
(
  nwr["amenity"~"^(bar|pub|nightclub|biergarten|hookah_lounge|karaoke_box|stripclub)$"](${bbox});
  nwr["tourism"="nightclub"](${bbox});
  nwr["leisure"="dance"](${bbox});
  nwr["amenity"="music_venue"](${bbox});
  nwr["amenity"="concert_hall"](${bbox});
  nwr["amenity"="theatre"]["live_music"="yes"](${bbox});
  nwr["craft"="brewery"](${bbox});
  nwr["amenity"="brewery"](${bbox});
  nwr["amenity"="restaurant"]["bar"="yes"](${bbox});
  nwr["amenity"="restaurant"]["cocktails"="yes"](${bbox});
  nwr["amenity"="restaurant"]["microbrewery"="yes"](${bbox});
  nwr["amenity"="cafe"]["bar"="yes"](${bbox});
  nwr["amenity"="karaoke"](${bbox});
  nwr["club"="nightclub"](${bbox});
);
out center tags;
`.trim()
}

function isDanceSchool(tags, name) {
  if (String(tags['dance:teaching'] ?? tags.teaching ?? '').toLowerCase() === 'yes') return true
  const schoolName = /\b(dance school|school of dance|dance academy|dance studios?|dancing school|dance cent(?:er|re)|dancer'?s studio|fitness|yoga|pilates|dance conservatory|flamenco conservatory|conservatory of flamenco|academia de arte|dance company|dance project|dance directions|dance makers|dance with me|northwest dance|art of dance|vip dance|k&r dance|performing arts studio|performance arts studio|hula studio|studio of movemint|studio gaga|kast academy|balance dance|ballet)\b/i
  const danceHall = /\b(bar|saloon|pub|club|ballroom|lounge|brewery|brewing|beer|disco|nightclub|dancehall|dance hall|emporium|cabaret)\b/i
  if (schoolName.test(name) && !danceHall.test(name)) return true
  const dancePoi = String(tags.leisure ?? '').toLowerCase() === 'dance'
  return dancePoi
    && /\b(dance|dancing|ballet|flamenco|academy|studio)\b/i.test(name)
    && !danceHall.test(name)
}

function categoryFor(tags) {
  const amenity = tags.amenity ?? ''
  if (amenity === 'nightclub' || tags.tourism === 'nightclub' || tags.leisure === 'dance') return 'Nightclub'
  if (amenity === 'music_venue' || amenity === 'concert_hall' || amenity === 'theatre') return 'Music Venue'
  if (amenity === 'karaoke_box' || amenity === 'karaoke') return 'Bar'
  if (amenity === 'brewery' || tags.craft === 'brewery') return 'Brewery'
  if (amenity === 'pub') return 'Pub'
  if (amenity === 'biergarten') return 'Beer Garden'
  if (amenity === 'cafe') return 'Café'
  if (amenity === 'restaurant') return 'Restaurant'
  return 'Bar'
}

function addressFor(tags, city) {
  const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ').trim()
  const locality = tags['addr:city'] || city.city
  const state = tags['addr:state'] || city.state
  if (street) return `${street}, ${locality}, ${state}`
  const full = String(tags['addr:full'] ?? '').trim()
  if (full && /\d/.test(full)) return full
  return `${city.city}, ${city.state}`
}

function coordsFor(element) {
  const lat = element.lat ?? element.center?.lat
  const lng = element.lon ?? element.center?.lon
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  return { lat, lng }
}

function scoreCandidate(row) {
  let score = 0
  if (row.category === 'Nightclub') score += 8
  if (row.category === 'Bar' || row.category === 'Pub') score += 6
  if (row.category === 'Music Venue') score += 5
  if (row.category === 'Brewery') score += 4
  if (row.hours) score += 3
  if (row.address.includes(',') && !row.address.startsWith(row.cityName)) score += 2
  return score
}

async function fetchOverpass(query) {
  let lastError = null
  for (let attempt = 1; attempt <= 4; attempt++) {
    for (const endpoint of OVERPASS_ENDPOINTS) {
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': USER_AGENT,
          },
          body: new URLSearchParams({ data: query }),
        })
        const text = await response.text()
        if (!response.ok) throw new Error(`${endpoint} returned ${response.status}`)
        if (!text.trim().startsWith('{')) throw new Error(`${endpoint} returned non-JSON`)
        return { endpoint, data: JSON.parse(text) }
      } catch (error) {
        lastError = error
        console.warn(`Failed ${endpoint} (attempt ${attempt}): ${error.message}`)
        await sleep(1500 * attempt)
      }
    }
  }
  throw lastError ?? new Error('All Overpass endpoints failed')
}

async function loadCityDump(city) {
  mkdirSync(CACHE_DIR, { recursive: true })
  const cachePath = resolve(CACHE_DIR, `${city.key}.json`)
  if (SKIP_FETCH) {
    if (existsSync(cachePath)) {
      return JSON.parse(readFileSync(cachePath, 'utf8'))
    }
    return { elements: [] }
  }
  const refreshSparse = process.argv.includes('--refresh-sparse') && SPARSE_CITY_KEYS.has(city.key)
  if (existsSync(cachePath) && !process.argv.includes('--refresh') && !refreshSparse) {
    return JSON.parse(readFileSync(cachePath, 'utf8'))
  }
  const query = queryFor(city)
  console.log(`Fetching ${city.city}, ${city.state} …`)
  const { endpoint, data } = await fetchOverpass(query)
  const payload = {
    fetchedAt: new Date().toISOString(),
    endpoint,
    query,
    elements: Array.isArray(data.elements) ? data.elements : [],
  }
  writeFileSync(cachePath, JSON.stringify(payload))
  console.log(`  ${payload.elements.length} OSM elements`)
  await sleep(4000)
  return payload
}

function existingDirectory() {
  return JSON.parse(readFileSync(DIRECTORY_PATH, 'utf8'))
}

function sqlEscape(value) {
  return String(value).replace(/'/g, "''")
}

function collectMigratedVenueIds() {
  const insertedIds = new Set()
  const uuidRe = /'(f5[0-9a-f]{6}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})'/gi
  for (const file of readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql')).sort()) {
    const content = readFileSync(resolve(MIGRATIONS_DIR, file), 'utf8')
    for (const line of content.split('\n')) {
      if (/^\s*UPDATE\b/i.test(line)) continue
      for (const match of line.matchAll(uuidRe)) {
        insertedIds.add(match[1].toLowerCase())
      }
    }
  }
  return insertedIds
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

function writeAdditiveMigration(rows, migratedIds, previousHoursIds) {
  const inserts = rows.filter((row) => !migratedIds.has(String(row[1]).toLowerCase()))
  const insertedSet = new Set(inserts.map((row) => String(row[1]).toLowerCase()))
  const hourUpdates = rows.filter(
    (row) => row[7] && !insertedSet.has(String(row[1]).toLowerCase()) && !previousHoursIds.has(String(row[1]).toLowerCase()),
  )
  if (inserts.length === 0 && hourUpdates.length === 0) {
    console.log('No new national venues or hours to migrate; historical migrations untouched.')
    return null
  }

  const lines = [
    '-- Additive national directory expansion from OpenStreetMap nightlife listings.',
    '-- Existing IDs, live scores, and curated-seed records stay untouched.',
    '-- Hours are written only when OSM opening_hours parsed cleanly.',
    '-- No live energy, events, or door status is seeded.',
    '',
  ]

  for (let i = 0; i < inserts.length; i += MIGRATION_BATCH_SIZE) {
    const chunk = inserts.slice(i, i + MIGRATION_BATCH_SIZE)
    lines.push('WITH listings(id, name, lat, lng, address, city, state, category, hours) AS (')
    lines.push('VALUES')
    chunk.forEach((row, index) => {
      const city = CITIES.find((item) => item.key === row[0])
      const hoursSql = row[7] ? `'${sqlEscape(JSON.stringify(row[7]))}'::jsonb` : 'NULL::jsonb'
      const comma = index === chunk.length - 1 ? '' : ','
      lines.push(
        `  ('${sqlEscape(row[1])}', '${sqlEscape(row[2])}', ${row[4]}, ${row[5]}, '${sqlEscape(row[3])}', '${sqlEscape(city.city)}', '${city.state}', '${sqlEscape(row[6])}', ${hoursSql})${comma}`,
      )
    })
    lines.push(')')
    lines.push('INSERT INTO public.venues(id, name, location_lat, location_lng, location_address, city, state, category, hours, pulse_score, score_velocity, seeded, inventory_source)')
    lines.push("SELECT id::uuid, name, lat, lng, address, city, state, category, hours, 0, 0, true, 'osm'")
    lines.push('FROM listings')
    lines.push('ON CONFLICT (id) DO NOTHING;')
    lines.push('')
  }

  for (const row of hourUpdates) {
    lines.push(
      `UPDATE public.venues SET hours = '${sqlEscape(JSON.stringify(row[7]))}'::jsonb WHERE id = '${sqlEscape(row[1])}' AND (hours IS NULL OR hours = '{}'::jsonb);`,
    )
  }

  const timestamp = nextMigrationTimestamp()
  const migrationPath = resolve(MIGRATIONS_DIR, `${timestamp}_national_directory_expand.sql`)
  writeFileSync(migrationPath, lines.join('\n') + '\n')
  console.log(`Wrote additive migration ${migrationPath} (${inserts.length} inserts, ${hourUpdates.length} hour updates)`)
  return migrationPath
}

const previous = existingDirectory()
const previousIds = new Set(previous.map((row) => row[1]))
const previousHoursIds = new Set(previous.filter((row) => row[7]).map((row) => String(row[1]).toLowerCase()))
const migratedIds = collectMigratedVenueIds()
const previousByCity = new Map()
for (const row of previous) {
  const list = previousByCity.get(row[0]) ?? []
  list.push(row)
  previousByCity.set(row[0], list)
}

const next = []
const summary = []

for (const city of CITIES) {
  if (city.key === 'seattle') continue
  let dump
  try {
    dump = await loadCityDump(city)
  } catch (error) {
    console.warn(`Keeping existing ${city.key} listings after OSM miss: ${error.message}`)
    const kept = [...(previousByCity.get(city.key) ?? [])]
    next.push(...kept)
    summary.push({ city: city.key, before: kept.length, after: kept.length, osm: 'miss' })
    continue
  }
  const kept = [...(previousByCity.get(city.key) ?? [])]
  const usedNames = new Set(kept.map((row) => normalizeName(row[2])))
  const candidates = []

  for (const element of dump.elements ?? []) {
    const tags = element.tags ?? {}
    const name = String(tags.name ?? '').trim()
    if (!name || name.length < 2) continue
    if (/^(bar|pub|club|nightclub|restaurant|cafe)$/i.test(name)) continue
    if (isDanceSchool(tags, name)) continue
    const coords = coordsFor(element)
    if (!coords) continue
    const hours = parseOsmHours(tags.opening_hours)
    candidates.push({
      name,
      lat: coords.lat,
      lng: coords.lng,
      address: addressFor(tags, city),
      category: categoryFor(tags),
      hours,
      osmType: element.type,
      osmId: element.id,
      cityName: city.city,
    })
  }

  candidates.sort((a, b) => scoreCandidate(b) - scoreCandidate(a) || a.name.localeCompare(b.name))

  for (const candidate of candidates) {
    const nameKey = normalizeName(candidate.name)
    const existing = kept.find((row) => normalizeName(row[2]) === nameKey)
    if (existing) {
      if (candidate.hours && !existing[7]) existing[7] = candidate.hours
      continue
    }
    const nearby = kept.some((row) => haversineM(row[4], row[5], candidate.lat, candidate.lng) <= PROXIMITY_M && normalizeName(row[2]) === nameKey)
    if (nearby || usedNames.has(nameKey)) continue
    if (kept.length >= capFor(city)) continue
    const nextId = venueId(city.key, candidate.osmType, candidate.osmId)
    if (kept.some((row) => row[1] === nextId) || previousIds.has(nextId)) continue
    const row = [
      city.key,
      nextId,
      candidate.name,
      candidate.address,
      Number(candidate.lat.toFixed(6)),
      Number(candidate.lng.toFixed(6)),
      candidate.category,
    ]
    if (candidate.hours) row.push(candidate.hours)
    kept.push(row)
    usedNames.add(nameKey)
  }

  kept.sort((a, b) => String(a[2]).localeCompare(String(b[2])))
  next.push(...kept)
  summary.push({ city: city.key, before: (previousByCity.get(city.key) ?? []).length, after: kept.length })
  console.log(`${city.key}: ${(previousByCity.get(city.key) ?? []).length} → ${kept.length}`)
}

writeFileSync(DIRECTORY_PATH, JSON.stringify(next) + '\n')
mkdirSync(CITY_DIRECTORY_DIR, { recursive: true })
for (const city of CITIES) {
  if (city.key === 'seattle') continue
  const rows = next.filter((row) => row[0] === city.key)
  writeFileSync(resolve(CITY_DIRECTORY_DIR, `${city.key}.json`), JSON.stringify(rows) + '\n')
}
writeAdditiveMigration(next, migratedIds, previousHoursIds)
console.log(`Wrote ${next.length} directory rows`)
console.table(summary)
