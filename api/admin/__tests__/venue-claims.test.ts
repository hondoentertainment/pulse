import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls = vi.hoisted(() => ({
  selects: [] as string[],
  updates: [] as Record<string, unknown>[],
  role: 'admin',
  authed: true,
}))

vi.mock('../../_lib/supabase-server.js', () => {
  const pending = {
    id: 'c1',
    venue_id: 'v1',
    user_id: 'user-9',
    status: 'pending',
    evidence: 'I own the lease',
    notes: 'call the gm',
    work_email: 'gm@neumos.com',
    work_email_confirmed_at: '2026-09-01T00:00:00.000Z',
    created_at: '2026-09-12T01:00:00.000Z',
    updated_at: '2026-09-12T01:05:00.000Z',
    reviewed_at: null,
    venues: {
      name: 'Neumos',
      neighborhood: 'Capitol Hill',
      website: 'https://neumos.com',
      owner_email_domain: 'neumos.com',
    },
  }
  const eventRow = {
    id: 'ev1',
    claim_id: 'c1',
    actor_id: 'user-9',
    event_type: 'submitted',
    reason: null,
    metadata: {},
    created_at: '2026-09-12T01:00:00.000Z',
  }
  const claimsQuery = {
    order: () => claimsQuery,
    limit: () => claimsQuery,
    eq: () => claimsQuery,
    then: (resolve: (value: { data: unknown; error: null }) => void) => {
      resolve({ data: [pending], error: null })
    },
  }
  const eventsQuery = {
    in: () => eventsQuery,
    order: () => eventsQuery,
    limit: () => eventsQuery,
    then: (resolve: (value: { data: unknown; error: null }) => void) => {
      resolve({ data: [eventRow], error: null })
    },
  }
  return {
    createUserClient: () => ({
      from: (table: string) => ({
        select: (cols: string) => {
          calls.selects.push(`${table}:${cols}`)
          return table === 'venue_claim_events' ? eventsQuery : claimsQuery
        },
        update: (payload: Record<string, unknown>) => {
          calls.updates.push(payload)
          return {
            eq: () => ({
              select: (cols: string) => {
                calls.selects.push(`${table}:${cols}`)
                return {
                  single: async () => ({
                    data: {
                      id: 'c1',
                      venue_id: 'v1',
                      status: calls.updates.at(-1)?.status ?? 'verified',
                      notes: typeof calls.updates.at(-1)?.notes === 'string'
                        ? calls.updates.at(-1)?.notes
                        : null,
                      reviewed_at: '2026-09-12T02:00:00.000Z',
                    },
                    error: null,
                  }),
                }
              },
            }),
          }
        },
      }),
    }),
  }
})

vi.mock('../../_lib/auth.js', () => ({
  requireAuth: () => (
    calls.authed
      ? { ok: true, context: { userId: 'admin-1', token: 'tok' } }
      : { ok: false, status: 401, code: 'unauthenticated', message: 'Missing Authorization header' }
  ),
  decodeJwt: () => ({ app_metadata: { role: calls.role } }),
}))

import handler from '../venue-claims.ts'

function mockRes() {
  return {
    statusCode: 200,
    body: null as unknown,
    setHeader: () => undefined,
    status(code: number) {
      this.statusCode = code
      return this
    },
    json(body: unknown) {
      this.body = body
      return this
    },
    end() {
      return this
    },
  }
}

describe('GET /api/admin/venue-claims', () => {
  beforeEach(() => {
    calls.selects.length = 0
    calls.updates.length = 0
    calls.role = 'admin'
    calls.authed = true
  })

  it('returns evidence, notes, user_id, work_email, domain match, and events for admin sessions', async () => {
    const res = mockRes()
    await handler({ method: 'GET', headers: {}, query: { status: 'pending' } } as never, res as never)
    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual({
      data: {
        claims: [{
          id: 'c1',
          venue_id: 'v1',
          user_id: 'user-9',
          status: 'pending',
          evidence: 'I own the lease',
          notes: 'call the gm',
          work_email: 'gm@neumos.com',
          work_email_confirmed_at: '2026-09-01T00:00:00.000Z',
          created_at: '2026-09-12T01:00:00.000Z',
          updated_at: '2026-09-12T01:05:00.000Z',
          reviewed_at: null,
          venue_name: 'Neumos',
          neighborhood: 'Capitol Hill',
          venue_website: 'https://neumos.com',
          owner_email_domain: 'neumos.com',
          domain_matches: true,
          matched_domain: 'neumos.com',
          events: [{
            id: 'ev1',
            claim_id: 'c1',
            actor_id: 'user-9',
            event_type: 'submitted',
            reason: null,
            created_at: '2026-09-12T01:00:00.000Z',
          }],
        }],
      },
    })
  })

  it('returns 401 for unauthenticated requests', async () => {
    calls.authed = false
    const res = mockRes()
    await handler({ method: 'GET', headers: {}, query: { status: 'pending' } } as never, res as never)
    expect(res.statusCode).toBe(401)
    expect(calls.selects).toEqual([])
  })

  it('rejects a non-admin with 403 before selecting claims', async () => {
    calls.role = 'user'
    const res = mockRes()
    await handler({ method: 'GET', headers: {}, query: { status: 'pending' } } as never, res as never)
    expect(res.statusCode).toBe(403)
    expect(JSON.stringify(res.body)).toMatch(/Admin role required/)
    expect(calls.selects).toEqual([])
  })
})

describe('PATCH /api/admin/venue-claims', () => {
  beforeEach(() => {
    calls.selects.length = 0
    calls.updates.length = 0
    calls.role = 'admin'
    calls.authed = true
  })

  it('verifies a claim without requiring notes', async () => {
    const res = mockRes()
    await handler({
      method: 'PATCH',
      headers: {},
      body: { claimId: 'c1', status: 'verified' },
    } as never, res as never)
    expect(res.statusCode).toBe(200)
    expect(calls.updates[0]).toMatchObject({ status: 'verified' })
    expect(calls.updates[0]).not.toHaveProperty('notes')
    expect(res.body).toEqual({
      data: {
        claim: {
          id: 'c1',
          venue_id: 'v1',
          status: 'verified',
          notes: null,
          reviewed_at: '2026-09-12T02:00:00.000Z',
        },
      },
    })
  })

  it('rejects a rejection request with an empty reason', async () => {
    const res = mockRes()
    await handler({
      method: 'PATCH',
      headers: {},
      body: { claimId: 'c1', status: 'rejected', notes: '   ' },
    } as never, res as never)
    expect(res.statusCode).toBe(400)
    expect(calls.updates).toEqual([])
  })

  it('stores a custom rejection reason', async () => {
    const res = mockRes()
    await handler({
      method: 'PATCH',
      headers: {},
      body: { claimId: 'c1', status: 'rejected', notes: 'Please provide an official venue email' },
    } as never, res as never)
    expect(res.statusCode).toBe(200)
    expect(calls.updates[0]).toMatchObject({
      status: 'rejected',
      notes: 'Please provide an official venue email',
    })
    expect(res.body).toEqual({
      data: {
        claim: {
          id: 'c1',
          venue_id: 'v1',
          status: 'rejected',
          notes: 'Please provide an official venue email',
          reviewed_at: '2026-09-12T02:00:00.000Z',
        },
      },
    })
  })
})
