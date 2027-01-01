// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_BATCH_SIZE,
  buildPostgresBatchSql,
  chunkArray,
  classifyRowAction,
  computeParityReport,
  loadNationalCatalog,
  parseSyncArgs,
  resolveTargetConfig,
  syncNationalVenues,
} from '../lib/national-catalog-sync.mjs'

describe('national-catalog-sync', () => {
  it('loads all national catalog venues across 49 non-Seattle markets with unique IDs', () => {
    const catalog = loadNationalCatalog()
    expect(catalog.length).toBeGreaterThanOrEqual(9842)
    const markets = new Set(catalog.map((row) => row.market))
    expect(markets.size).toBe(49)
    expect(markets.has('Seattle, WA')).toBe(false)
    expect(catalog[0]).toMatchObject({
      cityKey: expect.any(String),
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      name: expect.any(String),
      city: expect.any(String),
      state: expect.any(String),
    })
  })

  it('parses CLI arguments and enforces batch size bounds (250-500)', () => {
    expect(parseSyncArgs([])).toMatchObject({
      dryRun: false,
      batchSize: DEFAULT_BATCH_SIZE,
      market: null,
      startBatch: 1,
      skipParity: false,
      json: false,
    })

    expect(
      parseSyncArgs(['--dry-run', '--batch-size', '300', '--market=austin', '--start-batch=2', '--json']),
    ).toMatchObject({
      dryRun: true,
      batchSize: 300,
      market: 'austin',
      startBatch: 2,
      json: true,
    })

    expect(() => parseSyncArgs(['--batch-size', '100'])).toThrow(/between 250 and 500/)
    expect(() => parseSyncArgs(['--batch-size', '600'])).toThrow(/between 250 and 500/)
    expect(() => parseSyncArgs(['--unknown-flag'])).toThrow(/Unknown argument/)
  })

  it('requires explicit Postgres or Supabase service-role credentials for writes', () => {
    expect(() => resolveTargetConfig({})).toThrow(/Missing database credentials/)
    expect(() =>
      resolveTargetConfig({
        VITE_SUPABASE_URL: 'https://example.supabase.co',
        VITE_SUPABASE_ANON_KEY: 'anon-only',
      }),
    ).toThrow(/Missing database credentials/)

    expect(
      resolveTargetConfig(
        {
          VITE_SUPABASE_URL: 'https://example.supabase.co',
          VITE_SUPABASE_ANON_KEY: 'anon-only',
        },
        { allowAnonRead: true },
      ),
    ).toMatchObject({ mode: 'supabase', supabaseKey: 'anon-only' })

    expect(resolveTargetConfig({ DATABASE_URL: 'postgres://localhost/pulse' })).toMatchObject({
      mode: 'postgres',
      databaseUrl: 'postgres://localhost/pulse',
    })

    expect(
      resolveTargetConfig({
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
      }),
    ).toMatchObject({
      mode: 'supabase',
      supabaseUrl: 'https://example.supabase.co',
      supabaseKey: 'service-role-key',
    })
  })

  it('protects curated-seed, soft-deleted, claimed, and already-populated owner fields', () => {
    const catalogRow = {
      id: 'f55a2bdc-b302-5e80-83f1-977de9bda7d1',
      market: 'New York, NY',
      cityKey: 'new-york',
      name: 'Test Bar',
      location_address: '123 Main St, New York, NY',
      location_lat: 40.7,
      location_lng: -73.99,
      city: 'New York',
      state: 'NY',
      category: 'Bar',
      hours: { monday: '5:00 PM - 2:00 AM' },
    }

    // Missing -> insert
    expect(classifyRowAction(catalogRow, undefined)).toEqual({ action: 'insert', patch: null })

    // Curated seed -> skip
    expect(
      classifyRowAction(catalogRow, {
        id: catalogRow.id,
        location_address: 'New York, NY',
        hours: null,
        inventory_source: 'curated-seed',
        deleted_at: null,
        claim_verified: false,
      }),
    ).toEqual({ action: 'skip', patch: null })

    // Soft-deleted -> skip
    expect(
      classifyRowAction(catalogRow, {
        id: catalogRow.id,
        location_address: 'New York, NY',
        hours: null,
        inventory_source: 'osm',
        deleted_at: '2026-10-01T00:00:00Z',
        claim_verified: false,
      }),
    ).toEqual({ action: 'skip', patch: null })

    // Claimed venue -> skip even if hours/address empty
    expect(
      classifyRowAction(catalogRow, {
        id: catalogRow.id,
        location_address: 'New York, NY',
        hours: null,
        inventory_source: 'osm',
        deleted_at: null,
        claim_verified: true,
      }),
    ).toEqual({ action: 'skip', patch: null })

    // Existing owner-updated street address & hours -> skip
    expect(
      classifyRowAction(catalogRow, {
        id: catalogRow.id,
        location_address: '999 Owner Updated Ave, New York, NY',
        hours: { monday: '6:00 PM - 4:00 AM' },
        inventory_source: 'osm',
        deleted_at: null,
        claim_verified: false,
      }),
    ).toEqual({ action: 'skip', patch: null })

    // Existing city-only placeholder and empty hours -> update only missing fields
    expect(
      classifyRowAction(catalogRow, {
        id: catalogRow.id,
        location_address: 'New York, NY',
        hours: {},
        inventory_source: 'osm',
        deleted_at: null,
        claim_verified: false,
      }),
    ).toEqual({
      action: 'update',
      patch: {
        location_address: '123 Main St, New York, NY',
        hours: { monday: '5:00 PM - 2:00 AM' },
      },
    })
  })

  it('builds safe PostgreSQL SQL that never overwrites live metrics or curated-seed rows', () => {
    const sample = loadNationalCatalog().slice(0, 2)
    const writeSql = buildPostgresBatchSql(sample, { dryRun: false })
    expect(writeSql).toContain("v.inventory_source IS DISTINCT FROM 'curated-seed'")
    expect(writeSql).toContain('v.deleted_at IS NULL')
    expect(writeSql).toContain('COALESCE(v.claim_verified, false) = false')
    expect(writeSql).toContain('ON CONFLICT (id) DO NOTHING')
    expect(writeSql).not.toMatch(/SET[\s\S]*pulse_score\s*=/)
    expect(writeSql).not.toMatch(/SET[\s\S]*last_pulse_at\s*=/)

    const drySql = buildPostgresBatchSql(sample, { dryRun: true })
    expect(drySql).not.toContain('INSERT INTO')
    expect(drySql).not.toContain('UPDATE public.venues')
  })

  it('retries transient batch failures and computes post-sync parity', async () => {
    const sample = loadNationalCatalog().slice(0, 5)
    expect(chunkArray(sample, 2)).toHaveLength(3)

    let failedOnce = false
    const insertedIds = new Set<string>()
    const adapter = {
      mode: 'supabase',
      syncBatch: vi.fn(async (batch: typeof sample) => {
        if (!failedOnce) {
          failedOnce = true
          throw new Error('transient network timeout')
        }
        const byMarket = new Map<string, { market: string; inserted: number; updated: number; skipped: number }>()
        for (const row of batch) {
          insertedIds.add(row.id)
          const entry = byMarket.get(row.market) ?? { market: row.market, inserted: 0, updated: 0, skipped: 0 }
          entry.inserted += 1
          byMarket.set(row.market, entry)
        }
        return [...byMarket.values()]
      }),
      fetchAllVenues: vi.fn(async () =>
        [...insertedIds].map((id) => ({ id, city: 'New York', state: 'NY' })),
      ),
    }

    const result = await syncNationalVenues({
      catalog: sample,
      adapter,
      batchSize: 2,
      dryRun: false,
      retryDelayMs: 1,
    })

    expect(adapter.syncBatch).toHaveBeenCalledTimes(4) // 3 batches + 1 retry
    expect(result.totals).toEqual({ inserted: 5, updated: 0, skipped: 0, missing: 0 })
    expect(result.parity?.missingNationalTotal).toBe(0)

    const partialParity = computeParityReport(sample, new Set([sample[0].id]))
    expect(partialParity.presentNationalTotal).toBe(1)
    expect(partialParity.missingNationalTotal).toBe(4)
  })
})
