/**
 * POST /api/creators/attribute-purchase (SERVICE-ROLE ONLY)
 *
 * Called by `api/ticketing/confirm.ts` or the Stripe webhook when a ticket
 * is paid.  Body:
 *   {
 *     buyer_user_id: string,
 *     ticket_id: string,
 *     price_cents: number,
 *     venue_id?: string,
 *     commission_rate?: number   // optional override
 *   }
 *
 * Behavior:
 *  - Picks the most-recent pending referral_attributions row for the buyer,
 *    within the 30-day window (see referral-attribution.ts).
 *  - Rejects if the code is venue-scoped and the venue doesn't match.
 *  - Rejects self-referral as defense-in-depth.
 *  - Computes commission_cents = price_cents * rate (default 10%) and flips
 *    status='held'.
 *
 * Commission formula:  commission_cents = round(price_cents * rate)
 * Default rate:        0.10 (10%)
 *
 * This endpoint is NEVER called directly from the client; it is intentionally
 * gated behind the service-role key so attributions cannot be forged.  The
 * caller passes the platform service-role bearer.
 */
import {
  RequestLike,
  ResponseLike,
  setCors,
  jsonError,
} from './_shared.js'
import {
  getCreatorProfile,
  getReferralCode,
  listPendingAttributionsForUser,
  updateCreatorProfile,
  updateReferralAttribution,
} from './_store.js'
import {
  DEFAULT_COMMISSION_RATE,
  computeCommissionCents,
  isSelfReferral,
  isWithinAttributionWindow,
} from '../_lib/referral-attribution.js'
import {
  createAdminClient,
  getConfiguredSupabaseConfig,
} from '../_lib/supabase-server.js'

type AttributeBody = {
  buyer_user_id?: string
  ticket_id?: string
  price_cents?: number
  venue_id?: string
  commission_rate?: number
}

function hasServiceRoleKey(req: RequestLike): boolean {
  const header = req.headers?.['x-service-role-key'] ?? req.headers?.['X-Service-Role-Key']
  const expected = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!expected || typeof header !== 'string') return false
  return header === expected
}

export default async function handler(req: RequestLike, res: ResponseLike) {
  setCors(res)
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return jsonError(res, 405, 'Method not allowed')

  if (!hasServiceRoleKey(req)) return jsonError(res, 403, 'Forbidden')

  const body = (req.body ?? {}) as AttributeBody
  if (!body.buyer_user_id || !body.ticket_id || typeof body.price_cents !== 'number') {
    return jsonError(res, 400, 'buyer_user_id, ticket_id, price_cents required')
  }

  const adminClient = createAdminClient()
  if (!getConfiguredSupabaseConfig() || !adminClient) {
    return jsonError(res, 503, 'Creator database is not configured')
  }

  const rate =
    typeof body.commission_rate === 'number' && body.commission_rate > 0
      ? body.commission_rate
      : DEFAULT_COMMISSION_RATE

  try {
    // Find eligible pending attributions, most-recent wins.
    const allPendings = await listPendingAttributionsForUser(adminClient, body.buyer_user_id)
    const pendings = allPendings
      .filter((a) => isWithinAttributionWindow(a.created_at))
      .sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      )

    for (const attribution of pendings) {
      const codeRow = await getReferralCode(adminClient, attribution.code)
      if (!codeRow) continue

      // venue-scope guard
      if (codeRow.venue_id && body.venue_id && codeRow.venue_id !== body.venue_id) {
        continue
      }
      // defense-in-depth self-referral
      if (isSelfReferral(codeRow.creator_user_id, body.buyer_user_id)) {
        await updateReferralAttribution(adminClient, attribution.id, {
          status: 'voided',
          resolved_at: new Date().toISOString(),
        })
        continue
      }

      const commissionCents = computeCommissionCents(body.price_cents, rate)
      const nowIso = new Date().toISOString()
      const updated = await updateReferralAttribution(adminClient, attribution.id, {
        attributed_ticket_id: body.ticket_id,
        commission_cents: commissionCents,
        status: 'held',
        resolved_at: nowIso,
      })

      // best-effort earnings cache bump
      const profile = await getCreatorProfile(adminClient, codeRow.creator_user_id)
      if (profile) {
        await updateCreatorProfile(adminClient, profile.user_id, {
          total_earnings_cents: Number(profile.total_earnings_cents ?? 0) + commissionCents,
          updated_at: nowIso,
        })
      }

      return res.status(200).json({ data: updated })
    }

    return res.status(200).json({ data: null, reason: 'no-pending-attribution' })
  } catch (err) {
    return jsonError(
      res,
      500,
      err instanceof Error ? err.message : 'Failed to attribute purchase',
    )
  }
}
