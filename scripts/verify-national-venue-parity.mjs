/**
 * Verify that every venue ID in src/lib/national-venues.json exists in public.venues
 * and that all catalog venues with parsed hours or street addresses carry them in DB.
 *
 * Uses psql with standard PG* environment variables (PGHOST, PGPORT, PGUSER,
 * PGPASSWORD, PGDATABASE). Exits non-zero if any venue ID or enrichment is missing.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DIRECTORY_PATH = resolve(ROOT, 'src/lib/national-venues.json')

const catalog = JSON.parse(readFileSync(DIRECTORY_PATH, 'utf8'))
if (!Array.isArray(catalog) || catalog.length === 0) {
  console.error(`National venue catalog is empty or invalid: ${DIRECTORY_PATH}`)
  process.exit(1)
}

const env = {
  ...process.env,
  PGDATABASE: process.env.PGDATABASE || 'pulse',
}

const sql = [
  'SELECT id::text, COALESCE(location_address, \'\'),',
  '  CASE WHEN hours IS NOT NULL AND hours <> \'{}\'::jsonb THEN \'1\' ELSE \'0\' END',
  'FROM public.venues',
].join(' ')

const raw = execFileSync(
  'psql',
  ['-v', 'ON_ERROR_STOP=1', '-At', '-F', '\t', '-c', sql],
  { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
)

const dbVenues = new Map()
for (const line of raw.split('\n')) {
  if (!line) continue
  const [id, address, hasHours] = line.split('\t')
  dbVenues.set(id.toLowerCase(), {
    address,
    hasHours: hasHours === '1',
  })
}

const missingIds = []
const missingHoursIds = []
const missingStreetIds = []
let catalogWithHours = 0
let catalogWithStreet = 0

for (const row of catalog) {
  const id = String(row[1]).toLowerCase()
  const catalogHasStreet = /\d/.test(String(row[3] ?? ''))
  const catalogHasHours = Boolean(row[7] && typeof row[7] === 'object' && Object.keys(row[7]).length > 0)
  if (catalogHasStreet) catalogWithStreet += 1
  if (catalogHasHours) catalogWithHours += 1

  const dbRow = dbVenues.get(id)
  if (!dbRow) {
    missingIds.push(id)
    continue
  }
  if (catalogHasHours && !dbRow.hasHours) {
    missingHoursIds.push(id)
  }
  if (catalogHasStreet && !/\d/.test(dbRow.address)) {
    missingStreetIds.push(id)
  }
}

if (missingIds.length > 0 || missingHoursIds.length > 0 || missingStreetIds.length > 0) {
  if (missingIds.length > 0) {
    console.error(
      `National venue parity FAILED: ${missingIds.length} of ${catalog.length} catalog venue IDs are missing from public.venues.`,
    )
    console.error(`Sample missing IDs: ${missingIds.slice(0, 10).join(', ')}`)
  }
  if (missingHoursIds.length > 0) {
    console.error(
      `National venue parity FAILED: ${missingHoursIds.length} of ${catalogWithHours} venues with parsed hours are missing hours in public.venues.`,
    )
    console.error(`Sample missing hours IDs: ${missingHoursIds.slice(0, 10).join(', ')}`)
  }
  if (missingStreetIds.length > 0) {
    console.error(
      `National venue parity FAILED: ${missingStreetIds.length} of ${catalogWithStreet} venues with street addresses are missing street addresses in public.venues.`,
    )
    console.error(`Sample missing street address IDs: ${missingStreetIds.slice(0, 10).join(', ')}`)
  }
  process.exit(1)
}

console.log(
  `National venue parity OK: ${catalog.length}/${catalog.length} catalog IDs present in public.venues (${catalogWithHours} with hours, ${catalogWithStreet} with street addresses).`,
)
