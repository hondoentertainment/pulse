import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
export const DEFAULT_BATCH_SIZE = 400
export const MIN_BATCH_SIZE = 250
export const MAX_BATCH_SIZE = 500
const SUPABASE_IN_CHUNK_SIZE = 100
const SUPABASE_UPDATE_CONCURRENCY = 10

export function hasStreetAddress(address) {
  return /\d/.test(String(address ?? ''))
}

export function isEmptyHours(hours) {
  if (!hours || typeof hours !== 'object' || Array.isArray(hours)) return true
  return Object.keys(hours).length === 0
}

export function chunkArray(items, size) {
  const chunks = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

export function loadCityMetadata(rootDir = DEFAULT_ROOT) {
  const citiesPath = resolve(rootDir, 'src/lib/us-cities.ts')
  const source = readFileSync(citiesPath, 'utf8')
  const matches = [
    ...source.matchAll(
      /\{"key": "([^"]+)", "city": "([^"]+)", "state": "([^"]+)"/g,
    ),
  ]
  const map = new Map()
  for (const match of matches) {
    map.set(match[1], {
      key: match[1],
      city: match[2],
      state: match[3],
      market: `${match[2]}, ${match[3]}`,
    })
  }
  if (map.size !== 50) {
    throw new Error(`Expected 50 cities in src/lib/us-cities.ts, parsed ${map.size}`)
  }
  return map
}

export function loadNationalCatalog(rootDir = DEFAULT_ROOT, { market = null } = {}) {
  const cities = loadCityMetadata(rootDir)
  const catalogPath = resolve(rootDir, 'src/lib/national-venues.json')
  const rawRows = JSON.parse(readFileSync(catalogPath, 'utf8'))
  const seenIds = new Set()
  const venues = []

  for (const row of rawRows) {
    const [cityKey, id, name, address, lat, lng, category, hours] = row
    const cityInfo = cities.get(cityKey)
    if (!cityInfo) {
      throw new Error(`Unknown city key "${cityKey}" in national-venues.json for venue ${id}`)
    }
    if (market && cityKey !== market && cityInfo.market.toLowerCase() !== market.toLowerCase()) {
      continue
    }
    if (seenIds.has(id)) {
      throw new Error(`Duplicate venue id "${id}" in national-venues.json`)
    }
    seenIds.add(id)
    venues.push({
      cityKey,
      market: cityInfo.market,
      id,
      name: String(name),
      location_address: String(address ?? `${cityInfo.city}, ${cityInfo.state}`),
      location_lat: Number(lat),
      location_lng: Number(lng),
      city: cityInfo.city,
      state: cityInfo.state,
      category: String(category ?? 'Bar'),
      hours: !isEmptyHours(hours) ? hours : null,
    })
  }

  return venues
}

export function parseSyncArgs(argv = process.argv.slice(2)) {
  const options = {
    dryRun: false,
    batchSize: DEFAULT_BATCH_SIZE,
    market: null,
    startBatch: 1,
    skipParity: false,
    json: false,
    maxRetries: 3,
    help: false,
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--dry-run') {
      options.dryRun = true
    } else if (arg === '--skip-parity') {
      options.skipParity = true
    } else if (arg === '--json') {
      options.json = true
    } else if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg === '--batch-size' || arg.startsWith('--batch-size=')) {
      const raw = arg.includes('=') ? arg.split('=')[1] : argv[++i]
      const parsed = Number.parseInt(String(raw), 10)
      if (!Number.isInteger(parsed) || parsed < MIN_BATCH_SIZE || parsed > MAX_BATCH_SIZE) {
        throw new Error(`--batch-size must be an integer between ${MIN_BATCH_SIZE} and ${MAX_BATCH_SIZE}`)
      }
      options.batchSize = parsed
    } else if (arg === '--start-batch' || arg.startsWith('--start-batch=')) {
      const raw = arg.includes('=') ? arg.split('=')[1] : argv[++i]
      const parsed = Number.parseInt(String(raw), 10)
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error('--start-batch must be an integer >= 1')
      }
      options.startBatch = parsed
    } else if (arg === '--market' || arg.startsWith('--market=')) {
      const raw = arg.includes('=') ? arg.split('=')[1] : argv[++i]
      if (!raw) throw new Error('--market requires a city key or "City, ST" value')
      options.market = raw.trim()
    } else if (arg === '--max-retries' || arg.startsWith('--max-retries=')) {
      const raw = arg.includes('=') ? arg.split('=')[1] : argv[++i]
      const parsed = Number.parseInt(String(raw), 10)
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10) {
        throw new Error('--max-retries must be an integer between 1 and 10')
      }
      options.maxRetries = parsed
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }

  return options
}

export function resolveTargetConfig(env = process.env, { allowAnonRead = false } = {}) {
  const databaseUrl = env.DATABASE_URL?.trim()
  if (databaseUrl) {
    return { mode: 'postgres', databaseUrl, env }
  }

  const supabaseUrl = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim()
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_KEY || '').trim()
  if (supabaseUrl && serviceRoleKey) {
    return { mode: 'supabase', supabaseUrl, supabaseKey: serviceRoleKey }
  }

  if (env.PGHOST || env.PGDATABASE) {
    return { mode: 'postgres', databaseUrl: null, env }
  }

  if (allowAnonRead) {
    const anonKey = (env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim()
    if (supabaseUrl && anonKey) {
      return { mode: 'supabase', supabaseUrl, supabaseKey: anonKey }
    }
  }

  const requiredMsg = allowAnonRead
    ? 'Set DATABASE_URL (or PGHOST/PGDATABASE), SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY, or VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY.'
    : 'Set DATABASE_URL (or PGHOST/PGDATABASE) for direct PostgreSQL, or SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY for Supabase service-role writes.'
  throw new Error(`Missing database credentials. ${requiredMsg}`)
}

export function classifyRowAction(catalogRow, existingRow) {
  if (!existingRow) {
    return { action: 'insert', patch: null }
  }

  if (
    existingRow.deleted_at != null ||
    existingRow.inventory_source === 'curated-seed' ||
    existingRow.claim_verified === true
  ) {
    return { action: 'skip', patch: null }
  }

  const patch = {}
  const catalogHasStreet = hasStreetAddress(catalogRow.location_address)
  const existingHasStreet = hasStreetAddress(existingRow.location_address)
  if (catalogHasStreet && !existingHasStreet) {
    patch.location_address = catalogRow.location_address
  }

  const catalogHasHours = !isEmptyHours(catalogRow.hours)
  const existingHasHours = !isEmptyHours(existingRow.hours)
  if (catalogHasHours && !existingHasHours) {
    patch.hours = catalogRow.hours
  }

  if (Object.keys(patch).length > 0) {
    return { action: 'update', patch }
  }

  return { action: 'skip', patch: null }
}

function sqlEscape(value) {
  return String(value).replace(/'/g, "''")
}

export function buildPostgresBatchSql(batch, { dryRun = false } = {}) {
  const payload = batch.map((row) => ({
    id: row.id,
    market: row.market,
    name: row.name,
    location_lat: row.location_lat,
    location_lng: row.location_lng,
    location_address: row.location_address,
    city: row.city,
    state: row.state,
    category: row.category,
    hours: row.hours ?? null,
  }))
  const escapedJson = sqlEscape(JSON.stringify(payload))

  const catalogCte = `WITH catalog AS (
  SELECT
    x.id,
    x.market,
    x.name,
    x.location_lat,
    x.location_lng,
    x.location_address,
    x.city,
    x.state,
    x.category,
    x.hours,
    (x.location_address ~ '[0-9]') AS catalog_has_street,
    (x.hours IS NOT NULL AND x.hours <> '{}'::jsonb) AS catalog_has_hours
  FROM jsonb_to_recordset('${escapedJson}'::jsonb) AS x(
    id uuid,
    market text,
    name text,
    location_lat double precision,
    location_lng double precision,
    location_address text,
    city text,
    state text,
    category text,
    hours jsonb
  )
)`

  if (dryRun) {
    return `${catalogCte},
classified AS (
  SELECT
    c.market,
    CASE
      WHEN v.id IS NULL THEN 'insert'
      WHEN v.deleted_at IS NULL
        AND v.inventory_source IS DISTINCT FROM 'curated-seed'
        AND COALESCE(v.claim_verified, false) = false
        AND (
          (c.catalog_has_street AND (v.location_address IS NULL OR btrim(v.location_address) = '' OR v.location_address !~ '[0-9]'))
          OR
          (c.catalog_has_hours AND (v.hours IS NULL OR v.hours = '{}'::jsonb))
        )
      THEN 'update'
      ELSE 'skip'
    END AS action
  FROM catalog c
  LEFT JOIN public.venues v ON v.id = c.id
)
SELECT COALESCE(
  json_agg(json_build_object('market', market, 'inserted', inserted, 'updated', updated, 'skipped', skipped)),
  '[]'::json
)::text
FROM (
  SELECT
    market,
    count(*) FILTER (WHERE action = 'insert')::int AS inserted,
    count(*) FILTER (WHERE action = 'update')::int AS updated,
    count(*) FILTER (WHERE action = 'skip')::int AS skipped
  FROM classified
  GROUP BY market
) summary;`
  }

  return `${catalogCte},
updated AS (
  UPDATE public.venues v
  SET
    location_address = CASE
      WHEN c.catalog_has_street
        AND (v.location_address IS NULL OR btrim(v.location_address) = '' OR v.location_address !~ '[0-9]')
      THEN c.location_address
      ELSE v.location_address
    END,
    hours = CASE
      WHEN c.catalog_has_hours
        AND (v.hours IS NULL OR v.hours = '{}'::jsonb)
      THEN c.hours
      ELSE v.hours
    END,
    updated_at = TIMEZONE('utc'::text, NOW())
  FROM catalog c
  WHERE v.id = c.id
    AND v.deleted_at IS NULL
    AND v.inventory_source IS DISTINCT FROM 'curated-seed'
    AND COALESCE(v.claim_verified, false) = false
    AND (
      (c.catalog_has_street AND (v.location_address IS NULL OR btrim(v.location_address) = '' OR v.location_address !~ '[0-9]'))
      OR
      (c.catalog_has_hours AND (v.hours IS NULL OR v.hours = '{}'::jsonb))
    )
  RETURNING v.id, c.market
),
inserted AS (
  INSERT INTO public.venues (
    id,
    name,
    location_lat,
    location_lng,
    location_address,
    city,
    state,
    category,
    hours,
    pulse_score,
    score_velocity,
    seeded,
    inventory_source
  )
  SELECT
    c.id,
    c.name,
    c.location_lat,
    c.location_lng,
    c.location_address,
    c.city,
    c.state,
    c.category,
    CASE WHEN c.catalog_has_hours THEN c.hours ELSE NULL END,
    0,
    0,
    true,
    'osm'
  FROM catalog c
  WHERE NOT EXISTS (
    SELECT 1 FROM public.venues v WHERE v.id = c.id
  )
  ON CONFLICT (id) DO NOTHING
  RETURNING id
),
classified AS (
  SELECT
    c.market,
    CASE
      WHEN i.id IS NOT NULL THEN 'insert'
      WHEN u.id IS NOT NULL THEN 'update'
      ELSE 'skip'
    END AS action
  FROM catalog c
  LEFT JOIN inserted i ON i.id = c.id
  LEFT JOIN updated u ON u.id = c.id
)
SELECT COALESCE(
  json_agg(json_build_object('market', market, 'inserted', inserted, 'updated', updated, 'skipped', skipped)),
  '[]'::json
)::text
FROM (
  SELECT
    market,
    count(*) FILTER (WHERE action = 'insert')::int AS inserted,
    count(*) FILTER (WHERE action = 'update')::int AS updated,
    count(*) FILTER (WHERE action = 'skip')::int AS skipped
  FROM classified
  GROUP BY market
) summary;`
}

function runPsql(config, sql, { singleTransaction = false } = {}) {
  const args = ['-v', 'ON_ERROR_STOP=1', '-t', '-A', '-q']
  if (singleTransaction) {
    args.push('--single-transaction')
  }
  if (config.databaseUrl) {
    args.push(config.databaseUrl)
  }
  const result = spawnSync('psql', args, {
    input: sql,
    encoding: 'utf8',
    env: config.env ?? process.env,
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.error) {
    throw new Error(`Failed to execute psql: ${result.error.message}`)
  }
  if (result.status !== 0) {
    const stderr = (result.stderr || '').trim()
    throw new Error(`psql exited with status ${result.status}${stderr ? `: ${stderr}` : ''}`)
  }
  return (result.stdout || '').trim()
}

export function createPostgresAdapter(config) {
  return {
    mode: 'postgres',
    async syncBatch(batch, { dryRun = false } = {}) {
      const sql = buildPostgresBatchSql(batch, { dryRun })
      const output = runPsql(config, sql, { singleTransaction: !dryRun })
      const lines = output.split(/\r?\n/).filter(Boolean)
      const lastLine = lines[lines.length - 1] ?? '[]'
      return JSON.parse(lastLine)
    },
    async fetchAllVenues() {
      const sql = `SELECT COALESCE(
        json_agg(json_build_object('id', id::text, 'city', city, 'state', state)),
        '[]'::json
      )::text
      FROM public.venues;`
      const output = runPsql(config, sql)
      return JSON.parse(output || '[]')
    },
    async checkLiveIntelligence() {
      try {
        runPsql(config, 'SELECT 1 FROM public.get_live_venue_intelligence(1) LIMIT 1;')
        return { available: true, error: null }
      } catch (error) {
        return { available: false, error: error.message }
      }
    },
  }
}

async function runWithConcurrency(items, concurrency, fn) {
  const results = []
  let index = 0
  async function worker() {
    while (index < items.length) {
      const current = index++
      results[current] = await fn(items[current], current)
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker())
  await Promise.all(workers)
  return results
}

export async function createSupabaseAdapter(config, { createClientFn = null } = {}) {
  let createClient = createClientFn
  if (!createClient) {
    const mod = await import('@supabase/supabase-js')
    createClient = mod.createClient
  }
  const client = createClient(config.supabaseUrl, config.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  return {
    mode: 'supabase',
    async syncBatch(batch, { dryRun = false } = {}) {
      const existingById = new Map()
      for (const idChunk of chunkArray(batch.map((row) => row.id), SUPABASE_IN_CHUNK_SIZE)) {
        const { data, error } = await client
          .from('venues')
          .select('id, location_address, hours, inventory_source, deleted_at, claim_verified')
          .in('id', idChunk)
        if (error) {
          throw new Error(`Supabase select failed: ${error.message}`)
        }
        for (const row of data ?? []) {
          existingById.set(row.id, row)
        }
      }

      const toInsert = []
      const toUpdate = []
      const marketStats = new Map()
      const bump = (market, field) => {
        const entry = marketStats.get(market) ?? { market, inserted: 0, updated: 0, skipped: 0 }
        entry[field] += 1
        marketStats.set(market, entry)
      }

      for (const row of batch) {
        const existing = existingById.get(row.id)
        const { action, patch } = classifyRowAction(row, existing)
        if (action === 'insert') {
          toInsert.push(row)
          bump(row.market, 'inserted')
        } else if (action === 'update') {
          toUpdate.push({ row, patch })
          bump(row.market, 'updated')
        } else {
          bump(row.market, 'skipped')
        }
      }

      if (!dryRun) {
        if (toInsert.length > 0) {
          const payload = toInsert.map((row) => ({
            id: row.id,
            name: row.name,
            location_lat: row.location_lat,
            location_lng: row.location_lng,
            location_address: row.location_address,
            city: row.city,
            state: row.state,
            category: row.category,
            hours: row.hours ?? null,
            pulse_score: 0,
            score_velocity: 0,
            seeded: true,
            inventory_source: 'osm',
          }))
          const { error } = await client
            .from('venues')
            .upsert(payload, { onConflict: 'id', ignoreDuplicates: true })
          if (error) {
            throw new Error(`Supabase batch insert failed: ${error.message}`)
          }
        }

        if (toUpdate.length > 0) {
          await runWithConcurrency(toUpdate, SUPABASE_UPDATE_CONCURRENCY, async ({ row, patch }) => {
            const { error } = await client
              .from('venues')
              .update({
                ...patch,
                updated_at: new Date().toISOString(),
              })
              .eq('id', row.id)
              .is('deleted_at', null)
              .neq('inventory_source', 'curated-seed')
              .eq('claim_verified', false)
            if (error) {
              throw new Error(`Supabase update failed for venue ${row.id}: ${error.message}`)
            }
          })
        }
      }

      return [...marketStats.values()]
    },
    async fetchAllVenues() {
      const all = []
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await client
          .from('venues')
          .select('id,city,state')
          .order('id')
          .range(offset, offset + 999)
        if (error) {
          throw new Error(`Supabase venues fetch failed: ${error.message}`)
        }
        all.push(...(data ?? []))
        if (!data || data.length < 1000) break
      }
      return all
    },
    async checkLiveIntelligence() {
      const { error } = await client.rpc('get_live_venue_intelligence', { max_pulses: 1 })
      return { available: !error, error: error ? error.message : null }
    },
  }
}

export async function createAdapterFromEnv(env = process.env, options = {}) {
  const config = resolveTargetConfig(env, options)
  if (config.mode === 'postgres') {
    return createPostgresAdapter(config)
  }
  return createSupabaseAdapter(config)
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
}

export async function withRetries(fn, { maxRetries = 3, baseDelayMs = 250 } = {}) {
  let lastError = null
  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    try {
      return await fn(attempt)
    } catch (error) {
      lastError = error
      if (attempt < maxRetries) {
        await sleep(baseDelayMs * attempt)
      }
    }
  }
  throw lastError
}

export function computeParityReport(catalog, existingVenueIds) {
  const idSet = existingVenueIds instanceof Set ? existingVenueIds : new Set(existingVenueIds)
  const byMarket = new Map()
  let presentTotal = 0
  let missingTotal = 0
  const missingIds = []

  for (const row of catalog) {
    const entry = byMarket.get(row.market) ?? {
      cityKey: row.cityKey,
      expected: 0,
      present: 0,
      missing: 0,
      missingSampleIds: [],
    }
    entry.expected += 1
    if (idSet.has(row.id)) {
      entry.present += 1
      presentTotal += 1
    } else {
      entry.missing += 1
      missingTotal += 1
      missingIds.push(row.id)
      if (entry.missingSampleIds.length < 5) {
        entry.missingSampleIds.push(row.id)
      }
    }
    byMarket.set(row.market, entry)
  }

  const marketsPopulated = [...byMarket.values()].filter((m) => m.present > 0 && m.missing === 0).length

  return {
    expectedNationalTotal: catalog.length,
    presentNationalTotal: presentTotal,
    missingNationalTotal: missingTotal,
    nationalMarketsTotal: byMarket.size,
    nationalMarketsPopulated: marketsPopulated,
    nationalMarketCoverage: Object.fromEntries(
      [...byMarket.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    ),
    missingIds,
  }
}

export async function syncNationalVenues({
  catalog,
  adapter,
  batchSize = DEFAULT_BATCH_SIZE,
  dryRun = false,
  startBatch = 1,
  skipParity = false,
  maxRetries = 3,
  retryDelayMs = 250,
  onProgress = null,
}) {
  const batches = chunkArray(catalog, batchSize)
  const marketStats = new Map()

  for (const row of catalog) {
    if (!marketStats.has(row.market)) {
      marketStats.set(row.market, {
        cityKey: row.cityKey,
        expected: 0,
        inserted: 0,
        updated: 0,
        skipped: 0,
        missing: 0,
      })
    }
    marketStats.get(row.market).expected += 1
  }

  const totals = { inserted: 0, updated: 0, skipped: 0, missing: 0 }

  for (let i = startBatch - 1; i < batches.length; i += 1) {
    const batchNumber = i + 1
    const batch = batches[i]
    const batchResults = await withRetries(
      () => adapter.syncBatch(batch, { dryRun }),
      { maxRetries, baseDelayMs: retryDelayMs },
    )

    let batchInserted = 0
    let batchUpdated = 0
    let batchSkipped = 0
    for (const stat of batchResults) {
      const target = marketStats.get(stat.market)
      if (target) {
        target.inserted += stat.inserted
        target.updated += stat.updated
        target.skipped += stat.skipped
      }
      batchInserted += stat.inserted
      batchUpdated += stat.updated
      batchSkipped += stat.skipped
    }

    totals.inserted += batchInserted
    totals.updated += batchUpdated
    totals.skipped += batchSkipped

    if (onProgress) {
      onProgress({
        batchNumber,
        totalBatches: batches.length,
        batchSize: batch.length,
        inserted: batchInserted,
        updated: batchUpdated,
        skipped: batchSkipped,
      })
    }
  }

  let parity = null
  if (!skipParity) {
    const existingRows = await adapter.fetchAllVenues()
    const existingIds = new Set(existingRows.map((row) => row.id))
    parity = computeParityReport(catalog, existingIds)
    totals.missing = parity.missingNationalTotal
    for (const [market, cov] of Object.entries(parity.nationalMarketCoverage)) {
      const target = marketStats.get(market)
      if (target) {
        target.missing = cov.missing
      }
    }
  } else if (dryRun) {
    for (const stat of marketStats.values()) {
      stat.missing = stat.inserted
      totals.missing += stat.inserted
    }
  }

  const sortedMarkets = Object.fromEntries(
    [...marketStats.entries()].sort((a, b) => a[0].localeCompare(b[0])),
  )

  return {
    mode: adapter.mode,
    dryRun,
    totalCatalog: catalog.length,
    batchSize,
    totalBatches: batches.length,
    startBatch,
    totals,
    markets: sortedMarkets,
    parity,
  }
}
