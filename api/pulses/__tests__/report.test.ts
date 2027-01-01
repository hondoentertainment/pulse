import { beforeEach, describe, expect, it, vi } from 'vitest'

type QueryResult = { data: unknown; error: null }

const { access, selects, updates, audits } = vi.hoisted(() => ({
  selects: [] as { table: string; cols: string }[],
  updates: [] as Record<string, unknown>[],
  audits: [] as Record<string, unknown>[],
  access: {
    appRole: null as string | null,
    claim: null as { id: string } | null,
    staff: null as { user_id: string; role: string } | null,
    pulse: { id: 'p1', venue_id: 'neumos' } as { id: string; venue_id: string },
    reports: [{
      id: 'r1',
      pulse_id: 'p1',
      reporter_id: 'u2',
      reason: 'spam',
      details: null,
      created_at: '2026-09-12T01:00:00.000Z',
      status: 'pending',
      reviewed_at: null,
    }],
  },
}))

function chain(result: QueryResult, table: string) {
  const query: Record<string, unknown> = {}
  const self = () => query
  query.select = (cols: string) => {
    selects.push({ table, cols })
    return query
  }
  query.eq = self
  query.in = self
  query.order = self
  query.limit = self
  query.update = (payload: Record<string, unknown>) => {
    updates.push(payload)
    return query
  }
  query.maybeSingle = async () => result
  query.single = async () => result
  query.then = (resolve: (value: QueryResult) => void) => resolve(result)
  return query
}

vi.mock('../../_lib/supabase-server.js', () => ({
  createUserClient: () => ({
    from: (table: string) => {
      if (table === 'venue_claims') {
        return chain({ data: access.claim, error: null }, table)
      }
      if (table === 'venue_staff') {
        return chain({ data: access.staff, error: null }, table)
      }
      if (table === 'pulses') {
        const query = chain({
          data: { id: access.pulse.id, venue_id: access.pulse.venue_id },
          error: null,
        }, table)
        query.then = (resolve: (value: QueryResult) => void) => resolve({
          data: [{ id: access.pulse.id }],
          error: null,
        })
        return query
      }
      return chain({ data: access.reports, error: null }, table)
    },
  }),
}))

vi.mock('../../_lib/auth.js', () => ({
  VENUE_MANAGER_ROLES: ['owner', 'admin', 'manager'],
  requireAuth: () => ({
    ok: true,
    context: { userId: 'owner-1', token: 'tok' },
  }),
  verifySupabaseJwt: async () => ({
    ok: true,
    token: 'tok',
    user: {
      id: 'owner-1',
      appRole: access.appRole,
      isAdmin: access.appRole === 'admin',
      isModerator: access.appRole === 'admin' || access.appRole === 'moderator',
    },
  }),
}))

vi.mock('../../_lib/audit-log.js', () => ({
  writePartnerAuditLog: async (entry: Record<string, unknown>) => {
    audits.push(entry)
    return { ok: true }
  },
}))

import handler from '../report.ts'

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

describe('/api/pulses/report venue inbox access', () => {
  beforeEach(() => {
    access.appRole = null
    access.claim = null
    access.staff = null
    selects.length = 0
    updates.length = 0
    audits.length = 0
  })

  it('lists venue reports without who filed them', async () => {
    access.claim = { id: 'ok' }
    const res = mockRes()
    await handler({
      method: 'GET',
      headers: {},
      query: { venueId: 'neumos' },
    } as never, res as never)
    expect(res.statusCode).toBe(200)
    expect(selects.filter((row) => row.table === 'pulse_reports').map((row) => row.cols)).toEqual([
      'id, pulse_id, reason, details, created_at, status, reviewed_at',
    ])
    expect(res.body).toEqual({
      data: {
        reports: [{
          id: 'r1',
          pulse_id: 'p1',
          reason: 'spam',
          details: null,
          created_at: '2026-09-12T01:00:00.000Z',
          status: 'pending',
          reviewed_at: null,
        }],
      },
    })
    const json = JSON.stringify(res.body)
    expect(json).not.toContain('reporter_id')
    expect(json).not.toContain('u2')
  })

  it('rejects a pending claim from listing venue reports', async () => {
    const res = mockRes()
    await handler({
      method: 'GET',
      headers: {},
      query: { venueId: 'neumos' },
    } as never, res as never)
    expect(res.statusCode).toBe(403)
    expect(JSON.stringify(res.body)).toMatch(/Verified owner or admin required/)
  })

  it('rejects a pending claim from dismissing reports', async () => {
    const res = mockRes()
    await handler({
      method: 'PATCH',
      headers: {},
      body: { pulseId: 'p1', status: 'dismissed' },
    } as never, res as never)
    expect(res.statusCode).toBe(403)
    expect(JSON.stringify(res.body)).toMatch(/Verified claim required/)
  })

  it('allows a verified owner to dismiss by pulseId and persists reviewed_by + audit log', async () => {
    access.claim = { id: 'ok' }
    const res = mockRes()
    await handler({
      method: 'PATCH',
      headers: {},
      body: { pulseId: 'p1', status: 'dismissed' },
    } as never, res as never)
    expect(res.statusCode).toBe(200)
    expect(updates[0]).toMatchObject({ status: 'dismissed', reviewed_by: 'owner-1' })
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({
      actorId: 'owner-1',
      actorRole: 'verified_owner',
      action: 'pulse_report.triage',
    })
    expect(JSON.stringify(audits[0])).not.toContain('u2')
  })

  it('rejects door staff attempting PATCH /api/pulses/report with 403', async () => {
    access.staff = { user_id: 'owner-1', role: 'door' }
    const res = mockRes()
    await handler({
      method: 'PATCH',
      headers: {},
      body: { pulseId: 'p1', status: 'dismissed' },
    } as never, res as never)
    expect(res.statusCode).toBe(403)
  })

  it('allows manager venue_staff to dismiss reports, but blocks setting status to actioned', async () => {
    access.staff = { user_id: 'owner-1', role: 'manager' }

    const dismissRes = mockRes()
    await handler({
      method: 'PATCH',
      headers: {},
      body: { pulseId: 'p1', status: 'dismissed' },
    } as never, dismissRes as never)
    expect(dismissRes.statusCode).toBe(200)
    expect(updates[0]).toMatchObject({ status: 'dismissed', reviewed_by: 'owner-1' })

    const actionRes = mockRes()
    await handler({
      method: 'PATCH',
      headers: {},
      body: { pulseId: 'p1', status: 'actioned', reason: 'trying to action' },
    } as never, actionRes as never)
    expect(actionRes.statusCode).toBe(403)
  })

  it('allows a verified platform moderator to action a report and sets reviewed_by', async () => {
    access.appRole = 'moderator'
    const res = mockRes()
    await handler({
      method: 'PATCH',
      headers: {},
      body: { pulseId: 'p1', status: 'actioned', reason: 'Confirmed spam' },
    } as never, res as never)
    expect(res.statusCode).toBe(200)
    expect(updates[0]).toMatchObject({
      status: 'actioned',
      reviewed_by: 'owner-1',
      resolution_note: 'Confirmed spam',
    })
    expect(audits[0]).toMatchObject({ actorRole: 'moderator', action: 'pulse_report.triage' })
  })
})
