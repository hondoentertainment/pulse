/**
 * Unit tests for the admin-only POST /api/admin/venue-metadata handler.
 *
 * Strategy:
 *   - Mock `../../_lib/supabase-server` so `buildSupabaseClient` returns a
 *     chainable stub that records the `.update(...).eq(...).select(...)`
 *     calls, and we can assert the handler wrote the right row.
 *   - Mock `/auth/v1/user` via `globalThis.fetch` so `verifySupabaseJwt`
 *     authoritatively validates tokens and returns verified user metadata.
 *
 * The validateBody / buildUpdateRow helpers are also unit-tested directly
 * so we can cover the validation lattice without going through auth.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'

// ──────────────────────────────────────────────────────────────
// Mocks — declared before the import under test.
// ──────────────────────────────────────────────────────────────

interface MockCallLog {
  table?: string
  update?: Record<string, unknown>
  eq?: { column: string; value: unknown }
  select?: string
}

const mockCalls: MockCallLog[] = []
let mockDbResponse: { data: unknown; error: { message: string } | null } = {
  data: { id: 'venue_1' },
  error: null,
}

vi.mock('../../_lib/supabase-server.js', () => {
  return {
    createUserClient: () => buildStubClient(),
    getSupabaseConfig: () => ({ url: 'http://localhost', anonKey: 'anon' }),
  }
})
vi.mock('../../_lib/supabase-server.ts', () => {
  return {
    createUserClient: () => buildStubClient(),
    getSupabaseConfig: () => ({ url: 'http://localhost', anonKey: 'anon' }),
  }
})
vi.mock('../../_lib/supabase-server', () => {
  return {
    createUserClient: () => buildStubClient(),
    getSupabaseConfig: () => ({ url: 'http://localhost', anonKey: 'anon' }),
  }
})

function buildStubClient() {
  const call: MockCallLog = {}
  mockCalls.push(call)
  return {
    from(table: string) {
      call.table = table
      return {
        update(row: Record<string, unknown>) {
          call.update = row
          return {
            eq(column: string, value: unknown) {
              call.eq = { column, value }
              return {
                select(cols: string) {
                  call.select = cols
                  return {
                    single: () => Promise.resolve(mockDbResponse),
                  }
                },
              }
            },
          }
        },
      }
    },
  }
}

// ──────────────────────────────────────────────────────────────
// Module under test
// ──────────────────────────────────────────────────────────────

import handler, {
  buildUpdateRow,
  validateBody,
} from '../venue-metadata'

// ──────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────

let authResponse: { status: number; body: Record<string, unknown> } = {
  status: 200,
  body: { id: 'user_abc', email: 'admin@example.com', app_metadata: { role: 'admin' } },
}

const originalEnv = {
  SUPABASE_URL: process.env.SUPABASE_URL,
  SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
  SUPABASE_ADMIN_EMAILS: process.env.SUPABASE_ADMIN_EMAILS,
}

function mockAuthUser(body: Record<string, unknown>, status = 200) {
  authResponse = { status, body }
}

function buildRequest(
  body: unknown,
  token?: string,
): { method: string; headers: Record<string, string>; body: unknown } {
  return {
    method: 'POST',
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body,
  }
}

function buildResponse() {
  const headers: Record<string, string> = {}
  const captured: { status: number; body: unknown } = { status: 0, body: undefined }
  return {
    captured,
    headers,
    res: {
      status(code: number) {
        captured.status = code
        return this
      },
      setHeader(name: string, value: string) {
        headers[name] = value
      },
      json(payload: unknown) {
        captured.body = payload
      },
      end() {
        // no-op
      },
    },
  }
}

beforeEach(() => {
  mockCalls.length = 0
  mockDbResponse = { data: { id: 'venue_1' }, error: null }
  authResponse = {
    status: 200,
    body: { id: 'user_abc', email: 'admin@example.com', app_metadata: { role: 'admin' } },
  }
  process.env.SUPABASE_URL = 'https://test.supabase.co'
  process.env.SUPABASE_ANON_KEY = 'test-anon-key'
  delete process.env.SUPABASE_ADMIN_EMAILS

  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: authResponse.status >= 200 && authResponse.status < 300,
      status: authResponse.status,
      json: async () => authResponse.body,
    })),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  if (originalEnv.SUPABASE_URL === undefined) delete process.env.SUPABASE_URL
  else process.env.SUPABASE_URL = originalEnv.SUPABASE_URL
  if (originalEnv.SUPABASE_ANON_KEY === undefined) delete process.env.SUPABASE_ANON_KEY
  else process.env.SUPABASE_ANON_KEY = originalEnv.SUPABASE_ANON_KEY
  if (originalEnv.SUPABASE_ADMIN_EMAILS === undefined) delete process.env.SUPABASE_ADMIN_EMAILS
  else process.env.SUPABASE_ADMIN_EMAILS = originalEnv.SUPABASE_ADMIN_EMAILS
})

// ──────────────────────────────────────────────────────────────
// validateBody unit tests
// ──────────────────────────────────────────────────────────────

describe('validateBody', () => {
  it('requires venue_id', () => {
    const result = validateBody({ dress_code: 'casual' })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.some((e) => e.includes('venue_id'))).toBe(true)
    }
  })

  it('rejects unknown dress_code', () => {
    const result = validateBody({ venue_id: 'v1', dress_code: 'steampunk' })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.some((e) => e.includes('dress_code'))).toBe(true)
    }
  })

  it('rejects negative cover_charge_cents', () => {
    const result = validateBody({ venue_id: 'v1', cover_charge_cents: -5 })
    expect(result.ok).toBe(false)
  })

  it('rejects over-long cover_charge_note', () => {
    const result = validateBody({
      venue_id: 'v1',
      cover_charge_note: 'x'.repeat(121),
    })
    expect(result.ok).toBe(false)
  })

  it('rejects unsupported accessibility values', () => {
    const result = validateBody({
      venue_id: 'v1',
      accessibility_features: ['wheelchair_accessible', 'lava_lamps'],
    })
    expect(result.ok).toBe(false)
  })

  it('accepts a fully-populated valid payload', () => {
    const result = validateBody({
      venue_id: 'v1',
      dress_code: 'upscale',
      cover_charge_cents: 2500,
      cover_charge_note: 'Free before 11pm',
      accessibility_features: ['wheelchair_accessible', 'wheelchair_accessible', 'step_free_entry'],
      indoor_outdoor: 'both',
      capacity_hint: 120,
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value.dress_code).toBe('upscale')
      expect(result.value.accessibility_features).toEqual([
        'wheelchair_accessible',
        'step_free_entry',
      ])
    }
  })

  it('passes explicit nulls through (clear-field)', () => {
    const result = validateBody({
      venue_id: 'v1',
      dress_code: null,
      cover_charge_cents: null,
      cover_charge_note: null,
      indoor_outdoor: null,
      capacity_hint: null,
    })
    expect(result.ok).toBe(true)
  })
})

describe('buildUpdateRow', () => {
  it('only emits fields that were present', () => {
    const row = buildUpdateRow({ venue_id: 'v1', dress_code: 'casual' })
    expect(row).toEqual({ dress_code: 'casual' })
  })

  it('converts nulls into nulls so the DB column clears', () => {
    const row = buildUpdateRow({
      venue_id: 'v1',
      dress_code: null,
      cover_charge_note: null,
    })
    expect(row).toEqual({ dress_code: null, cover_charge_note: null })
  })
})

// ──────────────────────────────────────────────────────────────
// handler integration tests
// ──────────────────────────────────────────────────────────────

describe('POST /api/admin/venue-metadata — handler', () => {
  it('rejects missing Authorization with 401', async () => {
    const { res, captured } = buildResponse()
    await handler(buildRequest({ venue_id: 'v1' }), res)
    expect(captured.status).toBe(401)
    expect(mockCalls).toHaveLength(0)
  })

  it('rejects unsigned or invalid token rejected by /auth/v1/user with 401', async () => {
    mockAuthUser({ message: 'invalid JWT' }, 401)
    const { res, captured } = buildResponse()
    await handler(buildRequest({ venue_id: 'v1', dress_code: 'casual' }, 'forged.jwt.sig'), res)
    expect(captured.status).toBe(401)
    expect(mockCalls).toHaveLength(0)
  })

  it('rejects non-admin with 403', async () => {
    mockAuthUser({ id: 'user_abc', app_metadata: { role: 'user' } })
    const { res, captured } = buildResponse()
    await handler(buildRequest({ venue_id: 'v1', dress_code: 'casual' }, 'valid-token'), res)
    expect(captured.status).toBe(403)
    expect(mockCalls).toHaveLength(0)
  })

  it('rejects methods other than POST', async () => {
    const { res, captured } = buildResponse()
    await handler(
      { method: 'GET', headers: { authorization: 'Bearer valid-token' }, body: {} },
      res,
    )
    expect(captured.status).toBe(405)
  })

  it('rejects invalid payload with 400 and does not call Supabase', async () => {
    const { res, captured } = buildResponse()
    await handler(buildRequest({ venue_id: 'v1', dress_code: 'foo' }, 'valid-token'), res)
    expect(captured.status).toBe(400)
    expect(mockCalls).toHaveLength(0)
  })

  it('returns 400 when no updatable fields are supplied', async () => {
    const { res, captured } = buildResponse()
    await handler(buildRequest({ venue_id: 'v1' }, 'valid-token'), res)
    expect(captured.status).toBe(400)
  })

  it('writes the row on a valid admin payload', async () => {
    const { res, captured } = buildResponse()
    mockDbResponse = {
      data: {
        id: 'venue_1',
        dress_code: 'upscale',
        cover_charge_cents: 2500,
        cover_charge_note: 'Free before 11pm',
        accessibility_features: ['wheelchair_accessible'],
        indoor_outdoor: 'both',
        capacity_hint: 120,
      },
      error: null,
    }

    await handler(
      buildRequest(
        {
          venue_id: 'venue_1',
          dress_code: 'upscale',
          cover_charge_cents: 2500,
          cover_charge_note: 'Free before 11pm',
          accessibility_features: ['wheelchair_accessible'],
          indoor_outdoor: 'both',
          capacity_hint: 120,
        },
        'valid-token',
      ),
      res,
    )

    expect(captured.status).toBe(200)
    expect(mockCalls).toHaveLength(1)
    const call = mockCalls[0]
    expect(call.table).toBe('venues')
    expect(call.eq).toEqual({ column: 'id', value: 'venue_1' })
    expect(call.update).toMatchObject({
      dress_code: 'upscale',
      cover_charge_cents: 2500,
      cover_charge_note: 'Free before 11pm',
      accessibility_features: ['wheelchair_accessible'],
      indoor_outdoor: 'both',
      capacity_hint: 120,
    })
    expect(captured.body).toMatchObject({ data: { id: 'venue_1', dress_code: 'upscale' } })
  })

  it('surfaces a 500 when Supabase returns an error', async () => {
    const { res, captured } = buildResponse()
    mockDbResponse = { data: null, error: { message: 'rls denied' } }

    await handler(buildRequest({ venue_id: 'v1', dress_code: 'casual' }, 'valid-token'), res)
    expect(captured.status).toBe(500)
    expect(captured.body).toMatchObject({
      error: { code: 'persist_failed', details: 'rls denied' },
    })
  })

  it('accepts top-level role=admin (no nested app_metadata) as a fallback', async () => {
    mockAuthUser({ id: 'user_abc', role: 'admin' })
    const { res, captured } = buildResponse()
    await handler(buildRequest({ venue_id: 'v1', dress_code: 'casual' }, 'valid-token'), res)
    expect(captured.status).toBe(200)
  })

  it('accepts verified user whose email is in SUPABASE_ADMIN_EMAILS', async () => {
    process.env.SUPABASE_ADMIN_EMAILS = 'ops@pulse.app'
    mockAuthUser({ id: 'user_ops', email: 'ops@pulse.app', role: 'authenticated' })
    const { res, captured } = buildResponse()
    await handler(buildRequest({ venue_id: 'v1', dress_code: 'casual' }, 'valid-token'), res)
    expect(captured.status).toBe(200)
  })
})
