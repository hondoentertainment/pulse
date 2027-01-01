/**
 * POST /api/ticketing/refund
 *
 * Owner- or venue-admin-initiated refund. Eligibility:
 *   - ticket is `paid`
 *   - event has not started
 *   - refund requested >= 24h before event start (policy window)
 *
 * Full refund only — partial refunds are a v2. Venue admins may override the
 * 24h window by passing `force: true` (audit-logged via Stripe metadata).
 *
 * Body: { ticket_id: uuid, force?: boolean }
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
  verifySupabaseJwt,
  VENUE_MANAGER_ROLES,
  type VenueStaffRole,
} from '../_lib/auth.js'
import { writePartnerAuditLog } from '../_lib/audit-log.js'
import {
  badRequest,
  forbidden,
  handlePreflight,
  methodNotAllowed,
  serverError,
  unauthorized,
  type RequestLike,
  type ResponseLike,
} from '../_lib/http.js'
import { createRefund } from '../_lib/stripe.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const REFUND_WINDOW_MS = 24 * 60 * 60 * 1000

async function getVenueStaffRole(
  supabase: SupabaseClient,
  userId: string,
  venueId: string,
): Promise<VenueStaffRole | null> {
  const { data } = await supabase
    .from('venue_staff')
    .select('role')
    .eq('user_id', userId)
    .eq('venue_id', venueId)
    .maybeSingle()
  const role = (data as { role?: unknown } | null)?.role
  if (role === 'owner' || role === 'admin' || role === 'manager' || role === 'door') {
    return role
  }
  return null
}

export default async function handler(req: RequestLike, res: ResponseLike): Promise<void> {
  if (handlePreflight(req, res)) return
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST', 'OPTIONS'])

  const auth = await verifySupabaseJwt(req)
  if (!auth.ok || !auth.user) return unauthorized(res, auth.error ?? 'Unauthorized')
  const userId = auth.user.id

  const body = (req.body ?? {}) as { ticket_id?: unknown; force?: unknown }
  if (typeof body.ticket_id !== 'string' || !UUID_RE.test(body.ticket_id)) {
    return badRequest(res, 'validation_failed', ['ticket_id must be a uuid'])
  }
  const ticket_id = body.ticket_id
  const force = body.force === true

  const url = process.env.SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) return serverError(res, 'Supabase not configured')
  const supabase = createClient(url, serviceKey, { auth: { persistSession: false } })

  try {
    const { data: ticket } = await supabase
      .from('tickets')
      .select('id, user_id, event_id, status, stripe_payment_intent, price_cents')
      .eq('id', ticket_id)
      .maybeSingle()
    if (!ticket) {
      res.status(404).json({ error: 'ticket_not_found' })
      return
    }
    if (ticket.status !== 'paid') return badRequest(res, 'ticket_not_refundable')
    if (!ticket.stripe_payment_intent) return badRequest(res, 'missing_payment_intent')

    const { data: event } = await supabase
      .from('events')
      .select('id, venue_id, starts_at')
      .eq('id', ticket.event_id)
      .maybeSingle()
    if (!event) {
      res.status(404).json({ error: 'event_not_found' })
      return
    }

    const isOwner = ticket.user_id === userId
    const staffRole = await getVenueStaffRole(supabase, userId, event.venue_id)
    const isPlatformAdmin = auth.user.isAdmin
    const canManageRefund =
      isPlatformAdmin ||
      (staffRole !== null && (VENUE_MANAGER_ROLES as readonly string[]).includes(staffRole))

    if (force && !canManageRefund) {
      return forbidden(res, 'Owner, admin, or manager role required for forced refunds')
    }
    if (!isOwner && !canManageRefund) return forbidden(res)

    const eventStart = event.starts_at ? new Date(event.starts_at).getTime() : 0
    const msUntilStart = eventStart - Date.now()
    if (msUntilStart < REFUND_WINDOW_MS) {
      if (!(canManageRefund && force)) {
        return badRequest(res, 'outside_refund_window')
      }
    }

    const actorRole = isPlatformAdmin ? 'admin' : (staffRole ?? 'buyer')
    const refund = await createRefund(ticket.stripe_payment_intent, ticket.price_cents, {
      actor_id: userId,
      actor_role: actorRole,
      force: String(force),
      ticket_id,
    })

    const refundedAt = new Date().toISOString()
    const { error: updErr } = await supabase
      .from('tickets')
      .update({ status: 'refunded', refunded_at: refundedAt })
      .eq('id', ticket_id)
    if (updErr) return serverError(res, updErr.message)

    await writePartnerAuditLog(
      {
        actorId: userId,
        actorRole,
        action: 'ticket.refund',
        targetType: 'ticket',
        targetId: ticket_id,
        venueId: event.venue_id,
        beforeState: { status: ticket.status, price_cents: ticket.price_cents },
        afterState: { status: 'refunded', refunded_at: refundedAt },
        metadata: { force, refund_id: refund.id, event_id: event.id },
      },
      supabase,
    )

    res.status(200).json({ data: { ticket_id, refund_id: refund.id, status: 'refunded' } })
  } catch (err) {
    serverError(res, err instanceof Error ? err.message : 'Internal error')
  }
}
