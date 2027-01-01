import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: 'admin-token' } },
      }),
    },
  },
}))

import { isAdminSession, listOpsClaims, listVenueReportsOnServer } from '../ops-client'

describe('ops admin gate', () => {
  it('requires app_metadata.role admin', () => {
    expect(isAdminSession(null)).toBe(false)
    expect(isAdminSession({ user: { app_metadata: { role: 'user' } } })).toBe(false)
    expect(isAdminSession({ user: { app_metadata: { role: 'admin' } } })).toBe(true)
  })

  it('does not treat a regular JWT role as admin without app_metadata', () => {
    expect(isAdminSession({ user: { role: 'authenticated' } })).toBe(false)
    expect(isAdminSession({ user: { role: 'admin' } })).toBe(false)
  })
})

describe('ops queue data mapping', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns claim evidence, notes, user_id, work_email, domain match, and events for admin triage', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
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
      }),
    })))

    const claims = await listOpsClaims('pending')
    expect(claims).toEqual([{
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
    }])
  })

  it('does not return who filed a venue report', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        data: {
          reports: [{
            id: 'r1',
            pulse_id: 'p1',
            reporter_id: 'reporter-secret',
            reason: 'spam',
            details: 'bots',
            created_at: '2026-09-12T01:00:00.000Z',
            status: 'pending',
            reviewed_at: null,
          }],
        },
      }),
    })))

    const reports = await listVenueReportsOnServer('neumos')
    expect(reports).toEqual([{
      id: 'r1',
      pulse_id: 'p1',
      reason: 'spam',
      details: 'bots',
      created_at: '2026-09-12T01:00:00.000Z',
      status: 'pending',
      reviewed_at: null,
    }])
    const json = JSON.stringify(reports)
    expect(json).not.toContain('reporter-secret')
    expect(json).not.toContain('reporter_id')
  })
})
