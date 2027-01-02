/**
 * POST /api/creators/apply-referral
 *
 * Authenticated user enters a referral code (at onboarding or at checkout).
 * Creates a referral_attributions row with status='pending' and no ticket
 * linked yet.  The later `attribute-purchase.ts` step links the ticket.
 *
 * Rejects:
 *  - unknown / inactive / expired / maxed-out codes
 *  - self-referral (code owner == applying user)
 *  - duplicate pending rows for the same user+code (idempotent)
 */
import {
  RequestLike,
  ResponseLike,
  setCors,
  requireAuth,
  rateLimit,
  jsonError,
} from './_shared.js'
import {
  findPendingAttribution,
  getReferralCode,
  incrementReferralCodeUses,
  insertReferralAttribution,
} from './_store.js'
import { isSelfReferral } from '../_lib/referral-attribution.js'
import {
  createAdminClient,
  getConfiguredSupabaseConfig,
} from '../_lib/supabase-server.js'

type ApplyBody = { code?: string }

export default async function handler(req: RequestLike, res: ResponseLike) {
  setCors(res)
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return jsonError(res, 405, 'Method not allowed')

  const authed = requireAuth(req, res)
  if (!authed) return

  const rl = rateLimit(`apply-ref:${authed.userId}`, 10, 24 * 60 * 60 * 1000)
  if (!rl.allowed) return jsonError(res, 429, 'Rate limit exceeded')

  const body = (req.body ?? {}) as ApplyBody
  const code =
    typeof body.code === 'string' ? body.code.trim().toUpperCase() : ''
  if (!/^[A-Z0-9]{6,8}$/.test(code)) {
    return jsonError(res, 400, 'invalid code format')
  }

  const adminClient = createAdminClient()
  if (!getConfiguredSupabaseConfig() || !adminClient) {
    return jsonError(res, 503, 'Creator database is not configured')
  }

  try {
    const codeRow = await getReferralCode(adminClient, code)
    if (!codeRow || !codeRow.is_active) {
      return jsonError(res, 404, 'code not found or inactive')
    }

    const now = new Date()
    if (codeRow.valid_to && new Date(codeRow.valid_to) < now) {
      return jsonError(res, 410, 'code expired')
    }
    if (codeRow.max_uses && codeRow.uses_count >= codeRow.max_uses) {
      return jsonError(res, 410, 'code fully redeemed')
    }

    if (isSelfReferral(codeRow.creator_user_id, authed.userId)) {
      return jsonError(res, 400, 'cannot apply your own code')
    }

    // Idempotency: if the user already has a pending row for this code, return it.
    const existing = await findPendingAttribution(adminClient, authed.userId, code)
    if (existing) return res.status(200).json({ data: existing })

    const row = await insertReferralAttribution(adminClient, {
      code,
      referred_user_id: authed.userId,
    })
    await incrementReferralCodeUses(adminClient, code, codeRow.uses_count + 1)

    res.status(201).json({ data: row })
  } catch (err) {
    jsonError(
      res,
      500,
      err instanceof Error ? err.message : 'Failed to apply referral code',
    )
  }
}
