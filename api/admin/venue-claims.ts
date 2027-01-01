/**
 * GET   /api/admin/venue-claims?status=pending — list claims for admin ops triage
 *       including evidence, notes, user_id, work_email, work_email_confirmed_at,
 *       domain-match status, and recent audit events.
 * PATCH /api/admin/venue-claims
 *       Admin-only verify / reject. Body: { claimId, status, notes? }.
 *       Rejections require a non-empty `notes` reason.
 *
 * Strictly gated behind `app_metadata.role === 'admin'`.
 */

import {
  fail,
  handlePreflight,
  methodNotAllowed,
  ok,
  type RequestLike,
  type ResponseLike,
} from '../_lib/http.js'
import { requireAuth, decodeJwt } from '../_lib/auth.js'
import { asEnum, asString, isPlainObject } from '../_lib/validate.js'
import { createUserClient } from '../_lib/supabase-server.js'
import { matchWorkEmailDomain } from '../_lib/claim-email.js'

const OPS_CLAIM_LIST_SELECT =
  'id, venue_id, user_id, status, evidence, notes, work_email, work_email_confirmed_at, created_at, updated_at, reviewed_at, venues(name, neighborhood, website, owner_email_domain)'
const OPS_CLAIM_DECISION_SELECT = 'id, venue_id, status, notes, reviewed_at'
const OPS_CLAIM_EVENTS_SELECT =
  'id, claim_id, actor_id, event_type, reason, metadata, created_at'
const DECISIONS = ['verified', 'rejected'] as const

function isAdminToken(token: string): boolean {
  const claims = decodeJwt(token) as
    | (Record<string, unknown> & { app_metadata?: { role?: string } })
    | null
  const role =
    claims?.app_metadata && typeof claims.app_metadata.role === 'string'
      ? claims.app_metadata.role
      : undefined
  return role === 'admin'
}

function venueInfo(value: unknown): {
  name: string | null
  neighborhood: string | null
  website: string | null
  owner_email_domain: string | null
} {
  const row = Array.isArray(value) ? value[0] : value
  if (!row || typeof row !== 'object') {
    return { name: null, neighborhood: null, website: null, owner_email_domain: null }
  }
  const record = row as {
    name?: unknown
    neighborhood?: unknown
    website?: unknown
    owner_email_domain?: unknown
  }
  return {
    name: typeof record.name === 'string' ? record.name : null,
    neighborhood: typeof record.neighborhood === 'string' ? record.neighborhood : null,
    website: typeof record.website === 'string' ? record.website : null,
    owner_email_domain: typeof record.owner_email_domain === 'string' ? record.owner_email_domain : null,
  }
}

interface AdminClaimEvent {
  id: string
  claim_id: string
  actor_id: string | null
  event_type: string
  reason: string | null
  created_at: string
}

function adminClaim(
  row: {
    id?: unknown
    venue_id?: unknown
    user_id?: unknown
    status?: unknown
    evidence?: unknown
    notes?: unknown
    work_email?: unknown
    work_email_confirmed_at?: unknown
    created_at?: unknown
    updated_at?: unknown
    reviewed_at?: unknown
    venues?: unknown
  },
  eventsByClaimId: Map<string, AdminClaimEvent[]>,
) {
  const venue = venueInfo(row.venues)
  const workEmail = typeof row.work_email === 'string' ? row.work_email : null
  const domain = matchWorkEmailDomain(workEmail, {
    owner_email_domain: venue.owner_email_domain,
    website: venue.website,
  })
  const id = typeof row.id === 'string' ? row.id : ''
  return {
    id: row.id,
    venue_id: row.venue_id,
    user_id: typeof row.user_id === 'string' ? row.user_id : null,
    status: row.status,
    evidence: typeof row.evidence === 'string' ? row.evidence : null,
    notes: typeof row.notes === 'string' ? row.notes : null,
    work_email: workEmail,
    work_email_confirmed_at:
      typeof row.work_email_confirmed_at === 'string' ? row.work_email_confirmed_at : null,
    created_at: row.created_at,
    updated_at: row.updated_at ?? null,
    reviewed_at: row.reviewed_at ?? null,
    venue_name: venue.name,
    neighborhood: venue.neighborhood,
    venue_website: venue.website,
    owner_email_domain: venue.owner_email_domain,
    domain_matches: domain.matches,
    matched_domain: domain.matchedDomain,
    events: id ? (eventsByClaimId.get(id) ?? []) : [],
  }
}

function adminDecision(row: {
  id?: unknown
  venue_id?: unknown
  status?: unknown
  notes?: unknown
  reviewed_at?: unknown
} | null) {
  if (!row) return row
  return {
    id: row.id,
    venue_id: row.venue_id,
    status: row.status,
    notes: typeof row.notes === 'string' ? row.notes : null,
    reviewed_at: row.reviewed_at ?? null,
  }
}

export default async function handler(
  req: RequestLike,
  res: ResponseLike,
): Promise<void> {
  if (handlePreflight(req, res)) return
  if (req.method !== 'PATCH' && req.method !== 'GET') {
    methodNotAllowed(res, ['GET', 'PATCH'])
    return
  }

  const auth = requireAuth(req)
  if (!auth.ok) {
    fail(res, auth.status, auth.code, auth.message)
    return
  }
  if (!isAdminToken(auth.context.token)) {
    fail(res, 403, 'forbidden', 'Admin role required')
    return
  }

  const client = createUserClient(auth.context.token)

  if (req.method === 'GET') {
    const raw = req.query?.status
    const status = Array.isArray(raw) ? raw[0] : raw
    let query = client
      .from('venue_claims')
      .select(OPS_CLAIM_LIST_SELECT)
      .order('created_at', { ascending: false })
      .limit(100)
    if (status && status !== 'all') {
      query = query.eq('status', status)
    }
    const { data, error } = await query
    if (error) {
      fail(res, 500, 'claim_list_failed', error.message)
      return
    }

    const rows = data ?? []
    const claimIds = rows
      .map((row) => (typeof (row as { id?: unknown }).id === 'string' ? (row as { id: string }).id : ''))
      .filter(Boolean)

    const eventsByClaimId = new Map<string, AdminClaimEvent[]>()
    if (claimIds.length > 0) {
      try {
        const eventsQuery = client
          .from('venue_claim_events')
          .select(OPS_CLAIM_EVENTS_SELECT)
          .in('claim_id', claimIds)
          .order('created_at', { ascending: false })
          .limit(200)
        const { data: eventRows, error: eventsError } = await eventsQuery
        if (!eventsError && Array.isArray(eventRows)) {
          for (const rawEvent of eventRows) {
            const ev = rawEvent as Record<string, unknown>
            const cid = typeof ev.claim_id === 'string' ? ev.claim_id : ''
            if (!cid) continue
            const list = eventsByClaimId.get(cid) ?? []
            list.push({
              id: typeof ev.id === 'string' ? ev.id : '',
              claim_id: cid,
              actor_id: typeof ev.actor_id === 'string' ? ev.actor_id : null,
              event_type: typeof ev.event_type === 'string' ? ev.event_type : '',
              reason: typeof ev.reason === 'string' ? ev.reason : null,
              created_at: typeof ev.created_at === 'string' ? ev.created_at : '',
            })
            eventsByClaimId.set(cid, list)
          }
        }
      } catch {
        // Older environments without venue_claim_events still render claims cleanly.
      }
    }

    const claims = rows.map((row) => adminClaim(row, eventsByClaimId))
    ok(res, { claims })
    return
  }

  if (!isPlainObject(req.body)) {
    fail(res, 400, 'invalid_body', 'Request body must be a JSON object')
    return
  }

  const claimId = asString(req.body.claimId, 1, 128)
  const status = asEnum(req.body.status, DECISIONS)
  if (!claimId || !status) {
    fail(res, 400, 'invalid_input', 'claimId and status (verified|rejected) are required')
    return
  }

  let notes: string | undefined
  if (req.body.notes !== undefined && req.body.notes !== null) {
    if (typeof req.body.notes !== 'string' || req.body.notes.length > 500) {
      fail(res, 400, 'invalid_input', 'notes must be a string up to 500 characters')
      return
    }
    notes = req.body.notes.trim()
  }

  if (status === 'rejected' && !notes) {
    fail(res, 400, 'rejection_reason_required', 'A rejection reason is required when rejecting a claim')
    return
  }

  const update: Record<string, unknown> = {
    status,
    reviewed_at: new Date().toISOString(),
  }
  if (notes !== undefined) update.notes = notes || null

  const { data, error } = await client
    .from('venue_claims')
    .update(update)
    .eq('id', claimId)
    .select(OPS_CLAIM_DECISION_SELECT)
    .single()

  if (error) {
    fail(res, 500, 'claim_update_failed', error.message)
    return
  }

  ok(res, { claim: adminDecision(data) })
}
