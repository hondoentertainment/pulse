/**
 * Expand the national nightlife directory from OpenStreetMap.
 * Keeps existing venue IDs. Does not invent names, hours, events, or live energy.
 *
 * Usage:
 *   node scripts/build-national-osm-catalog.mjs
 *   node scripts/build-national-osm-catalog.mjs --skip-fetch
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseOsmHours } from './osm-hours.mjs'
import {
  formatDomesticAddress,
  hasForeignAddressTags,
  haversineM,
  isDomesticCoord,
  parseCityStateFromAddress,
  resolveOwnerMarket,
} from './national-osm-geo.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SKIP_FETCH = process.argv.includes('--skip-fetch')
const MIGRATION_FLAG_INDEX = process.argv.indexOf('--write-migration')
const WRITE_MIGRATION_PATH = MIGRATION_FLAG_INDEX >= 0 && process.argv[MIGRATION_FLAG_INDEX + 1]
  ? resolve(ROOT, process.argv[MIGRATION_FLAG_INDEX + 1])
  : null
const CACHE_DIR = resolve(ROOT, 'supabase/seeds/osm-national')
const DIRECTORY_PATH = resolve(ROOT, 'src/lib/national-venues.json')
const CITY_DIRECTORY_DIR = resolve(ROOT, 'src/lib/national-directory')
const CITIES_PATH = resolve(ROOT, 'src/lib/us-cities.ts')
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
const PROXIMITY_M = 100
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
area["ISO3166-1"="US"][admin_level=2]->.us;
(
  nwr["amenity"~"^(bar|pub|nightclub|biergarten|hookah_lounge|karaoke_box|stripclub)$"](area.us)(${bbox});
  nwr["tourism"="nightclub"](area.us)(${bbox});
  nwr["leisure"="dance"](area.us)(${bbox});
  nwr["amenity"="music_venue"](area.us)(${bbox});
  nwr["amenity"="concert_hall"](area.us)(${bbox});
  nwr["amenity"="theatre"]["live_music"="yes"](area.us)(${bbox});
  nwr["craft"="brewery"](area.us)(${bbox});
  nwr["amenity"="brewery"](area.us)(${bbox});
  nwr["amenity"="restaurant"]["bar"="yes"](area.us)(${bbox});
  nwr["amenity"="restaurant"]["cocktails"="yes"](area.us)(${bbox});
  nwr["amenity"="restaurant"]["microbrewery"="yes"](area.us)(${bbox});
  nwr["amenity"="cafe"]["bar"="yes"](area.us)(${bbox});
  nwr["amenity"="karaoke"](area.us)(${bbox});
  nwr["club"="nightclub"](area.us)(${bbox});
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

function addressFor(tags, city, coords = null) {
  return formatDomesticAddress(tags, city, {
    cities: CITIES,
    coords,
    allowCityOnlyFallback: true,
  })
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
    return existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf8')) : { elements: [] }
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

function writeMigration(rows, previousIds) {
  const inserts = rows.filter((row) => !previousIds.has(row[1]))
  const hourUpdates = rows.filter((row) => row[7])
  const lines = [
    '-- Expand the national directory with OpenStreetMap nightlife listings.',
    '-- Existing IDs stay. Hours are written only when OSM opening_hours parsed cleanly.',
    '-- No live energy, events, or door status is seeded.',
    '',
  ]
  if (inserts.length > 0) {
    lines.push('WITH listings(id,name,lat,lng,address,city,state,category) AS (')
    lines.push('VALUES')
    inserts.forEach((row, index) => {
      const city = CITIES.find((item) => item.key === row[0])
      const comma = index === inserts.length - 1 ? '' : ','
      lines.push(
        `  ('${sqlEscape(row[1])}', '${sqlEscape(row[2])}', ${row[4]}, ${row[5]}, '${sqlEscape(row[3])}', '${sqlEscape(city.city)}', '${city.state}', '${sqlEscape(row[6])}')${comma}`,
      )
    })
    lines.push(')')
    lines.push('INSERT INTO public.venues(id,name,location_lat,location_lng,location_address,city,state,category,pulse_score,score_velocity,seeded,inventory_source)')
    lines.push("SELECT id::uuid,name,lat,lng,address,city,state,category,0,0,true,'osm'")
    lines.push('FROM listings l WHERE NOT EXISTS (')
    lines.push(' SELECT 1 FROM public.venues v WHERE v.id=l.id::uuid')
    lines.push(' OR (lower(v.city)=lower(l.city) AND v.state=l.state AND lower(v.name)=lower(l.name))')
    lines.push(') ON CONFLICT DO NOTHING;')
    lines.push('')
  }
  for (const row of hourUpdates) {
    lines.push(
      `UPDATE public.venues SET hours = '${sqlEscape(JSON.stringify(row[7]))}'::jsonb WHERE id = '${sqlEscape(row[1])}' AND (hours IS NULL OR hours = '{}'::jsonb);`,
    )
  }
  if (!WRITE_MIGRATION_PATH) return
  writeFileSync(WRITE_MIGRATION_PATH, lines.join('\n') + '\n')
}

function hasStreetAddress(address) {
  return /\d/.test(String(address ?? ''))
}

/**
 * Clean existing rows: drop foreign venues and consolidate cross-city duplicate clusters
 * (within PROXIMITY_M and matching normalized name) onto a single canonical owning market.
 */
function cleanAndDeduplicateExisting(rows) {
  const domestic = []
  const droppedForeign = []
  for (const row of rows) {
    if (!isDomesticCoord(row[4], row[5], row[0])) {
      droppedForeign.push(row)
      continue
    }
    domestic.push([...row])
  }

  // Build connected components of cross-city duplicates within PROXIMITY_M with same normalized name
  const parent = domestic.map((_, i) => i)
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  const union = (a, b) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[rb] = ra
  }

  const byName = new Map()
  for (let i = 0; i < domestic.length; i++) {
    const key = normalizeName(domestic[i][2])
    const list = byName.get(key) ?? []
    list.push(i)
    byName.set(key, list)
  }

  for (const indices of byName.values()) {
    if (indices.length < 2) continue
    for (let a = 0; a < indices.length; a++) {
      for (let b = a + 1; b < indices.length; b++) {
        const ra = domestic[indices[a]]
        const rb = domestic[indices[b]]
        if (ra[0] === rb[0]) continue
        if (haversineM(ra[4], ra[5], rb[4], rb[5]) <= PROXIMITY_M) {
          union(indices[a], indices[b])
        }
      }
    }
  }

  const clusters = new Map()
  for (let i = 0; i < domestic.length; i++) {
    const root = find(i)
    const list = clusters.get(root) ?? []
    list.push(domestic[i])
    clusters.set(root, list)
  }

  const cityByKey = new Map(CITIES.map((c) => [c.key, c]))
  const kept = []
  const droppedDuplicates = []

  for (const cluster of clusters.values()) {
    if (cluster.length === 1) {
      kept.push(cluster[0])
      continue
    }
    // Check if all rows in the cluster agree on an explicit addr:city from OSM
    const parsed = cluster.map((r) => parseCityStateFromAddress(r[3]))
    const uniqueCities = new Set(parsed.map((p) => p.city.toLowerCase()).filter(Boolean))
    const agreedCity = uniqueCities.size === 1 ? parsed[0].city : ''
    const agreedState = uniqueCities.size === 1 ? parsed[0].state : ''

    const avgLat = cluster.reduce((sum, r) => sum + r[4], 0) / cluster.length
    const avgLng = cluster.reduce((sum, r) => sum + r[5], 0) / cluster.length
    const owner = resolveOwnerMarket(avgLat, avgLng, agreedCity, agreedState, CITIES)

    let winner = cluster.find((r) => r[0] === owner.key)
    if (!winner) {
      winner = [...cluster].sort((a, b) => {
        const ca = cityByKey.get(a[0])
        const cb = cityByKey.get(b[0])
        const da = ca ? haversineM(a[4], a[5], ca.lat, ca.lng) : Infinity
        const db = cb ? haversineM(b[4], b[5], cb.lat, cb.lng) : Infinity
        return da - db
      })[0]
    }

    for (const row of cluster) {
      if (row === winner) continue
      if (row[7] && !winner[7]) winner[7] = row[7]
      if (!hasStreetAddress(winner[3]) && hasStreetAddress(row[3])) {
        winner[3] = row[3]
      }
      droppedDuplicates.push(row)
    }
    kept.push(winner)
  }

  return { kept, droppedForeign, droppedDuplicates }
}

const previous = existingDirectory()
const previousIds = new Set(previous.map((row) => row[1]))
const previousCountByCity = new Map()
for (const row of previous) {
  previousCountByCity.set(row[0], (previousCountByCity.get(row[0]) ?? 0) + 1)
}

const { kept: cleanedExisting, droppedForeign, droppedDuplicates } = cleanAndDeduplicateExisting(previous)
const keptByCity = new Map()
for (const city of CITIES) {
  if (city.key === 'seattle') continue
  keptByCity.set(city.key, [])
}
for (const row of cleanedExisting) {
  const list = keptByCity.get(row[0])
  if (list) list.push(row)
}

// Phase 1: Load OSM dumps for all 49 non-Seattle markets and assign each physical element
// to one canonical owner market BEFORE minting any UUIDs.
const nonSeattleCities = CITIES.filter((c) => c.key !== 'seattle')
const globalCandidatesByOsmKey = new Map()

for (const city of nonSeattleCities) {
  let dump
  try {
    dump = await loadCityDump(city)
  } catch (error) {
    console.warn(`Skipping OSM fetch for ${city.key} after miss: ${error.message}`)
    continue
  }
  for (const element of dump.elements ?? []) {
    const tags = element.tags ?? {}
    const name = String(tags.name ?? '').trim()
    if (!name || name.length < 2) continue
    if (/^(bar|pub|club|nightclub|restaurant|cafe)$/i.test(name)) continue
    if (isDanceSchool(tags, name)) continue
    if (hasForeignAddressTags(tags)) continue
    const coords = coordsFor(element)
    if (!coords || !isDomesticCoord(coords.lat, coords.lng)) continue

    const ownerCity = resolveOwnerMarket(
      coords.lat,
      coords.lng,
      tags['addr:city'],
      tags['addr:state'],
      CITIES,
    )
    if (!ownerCity || !isDomesticCoord(coords.lat, coords.lng, ownerCity.key)) continue

    const address = addressFor(tags, ownerCity, coords)
    if (!address) continue

    const osmKey = `${element.type}/${element.id}`
    if (globalCandidatesByOsmKey.has(osmKey)) continue

    const hours = parseOsmHours(tags.opening_hours)
    globalCandidatesByOsmKey.set(osmKey, {
      ownerKey: ownerCity.key,
      cityName: ownerCity.city,
      name,
      nameKey: normalizeName(name),
      lat: coords.lat,
      lng: coords.lng,
      address,
      category: categoryFor(tags),
      hours,
      osmType: element.type,
      osmId: element.id,
    })
  }
}

// Phase 2: Global proximity + normalized-name deduplication across all 49 markets
const allCandidates = [...globalCandidatesByOsmKey.values()].sort(
  (a, b) => scoreCandidate(b) - scoreCandidate(a) || a.name.localeCompare(b.name),
)

const existingByName = new Map()
for (const row of cleanedExisting) {
  const key = normalizeName(row[2])
  const list = existingByName.get(key) ?? []
  list.push(row)
  existingByName.set(key, list)
}

const acceptedCandidatesByName = new Map()
const candidatesByOwnerCity = new Map(nonSeattleCities.map((c) => [c.key, []]))

for (const candidate of allCandidates) {
  // Check against all existing kept rows across ALL 49 markets
  const existingMatches = existingByName.get(candidate.nameKey) ?? []
  const matchingExisting = existingMatches.find(
    (row) => row[0] === candidate.ownerKey || haversineM(row[4], row[5], candidate.lat, candidate.lng) <= PROXIMITY_M,
  )
  if (matchingExisting) {
    if (candidate.hours && !matchingExisting[7]) matchingExisting[7] = candidate.hours
    continue
  }

  // Check against already-accepted new candidates across ALL 49 markets
  const acceptedMatches = acceptedCandidatesByName.get(candidate.nameKey) ?? []
  const duplicateAccepted = acceptedMatches.some(
    (other) => other.ownerKey === candidate.ownerKey || haversineM(other.lat, other.lng, candidate.lat, candidate.lng) <= PROXIMITY_M,
  )
  if (duplicateAccepted) continue

  acceptedMatches.push(candidate)
  acceptedCandidatesByName.set(candidate.nameKey, acceptedMatches)
  candidatesByOwnerCity.get(candidate.ownerKey)?.push(candidate)
}

// Phase 3: Mint f5 city-prefixed UUIDs only for each element's single canonical owner market
const next = []
const summary = []
const usedIds = new Set(cleanedExisting.map((row) => row[1]))

for (const city of nonSeattleCities) {
  const kept = keptByCity.get(city.key) ?? []
  const usedNames = new Set(kept.map((row) => normalizeName(row[2])))
  const cityCandidates = candidatesByOwnerCity.get(city.key) ?? []

  for (const candidate of cityCandidates) {
    if (usedNames.has(candidate.nameKey)) continue
    if (kept.length >= capFor(city)) break
    const nextId = venueId(city.key, candidate.osmType, candidate.osmId)
    if (usedIds.has(nextId) || previousIds.has(nextId)) continue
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
    usedNames.add(candidate.nameKey)
    usedIds.add(nextId)
  }

  kept.sort((a, b) => String(a[2]).localeCompare(String(b[2])))
  next.push(...kept)
  const beforeCount = previousCountByCity.get(city.key) ?? 0
  summary.push({ city: city.key, before: beforeCount, after: kept.length })
  console.log(`${city.key}: ${beforeCount} → ${kept.length}`)
}

writeFileSync(DIRECTORY_PATH, JSON.stringify(next) + '\n')
mkdirSync(CITY_DIRECTORY_DIR, { recursive: true })
for (const city of nonSeattleCities) {
  const rows = next.filter((row) => row[0] === city.key)
  writeFileSync(resolve(CITY_DIRECTORY_DIR, `${city.key}.json`), JSON.stringify(rows) + '\n')
}
writeMigration(next, previousIds)
console.log(`Removed ${droppedForeign.length} foreign rows and ${droppedDuplicates.length} duplicate rows`)
console.log(`Wrote ${next.length} directory rows`)
console.table(summary)
