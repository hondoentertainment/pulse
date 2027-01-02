/**
 * /api/creators/referral-codes
 *
 *   POST   — create a new code for the authenticated creator.
 *   GET    — list the authenticated creator's codes.
 *   DELETE — deactivate a code by ?code=XXXX (soft delete, sets is_active=false).
 *
 * Create is rate-limited to 5 codes/creator/day.  Collision-safe via
 * generateUniqueCode() in _lib.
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
  deactivateReferralCode,
  getReferralCode,
  insertReferralCode,
  listReferralCodesForCreator,
  referralCodeExists,
} from './_store.js'
import { generateUniqueCode } from '../_lib/referral-code-gen.js'
import {
  createAdminClient,
  createUserClient,
  getConfiguredSupabaseConfig,
} from '../_lib/supabase-server.js'

type CreateBody = {
  venue_id?: string | null
  discount_cents?: number | null
  valid_to?: string | null
  max_uses?: number | null
}

export default async function handler(req: RequestLike, res: ResponseLike) {
  setCors(res)
  if (req.method === 'OPTIONS') return res.status(200).end()

  const authed = requireAuth(req, res)
  if (!authed) return

  if (req.method === 'GET') {
    if (!getConfiguredSupabaseConfig()) {
      return jsonError(res, 503, 'Creator database is not configured')
    }
    try {
      const userClient = createUserClient(authed.token)
      const codes = await listReferralCodesForCreator(userClient, authed.userId)
      return res.status(200).json({ data: codes })
    } catch (err) {
      return jsonError(
        res,
        500,
        err instanceof Error ? err.message : 'Failed to list referral codes',
      )
    }
  }

  if (req.method === 'POST') {
    const rl = rateLimit(`codes:${authed.userId}`, 5, 24 * 60 * 60 * 1000)
    if (!rl.allowed) return jsonError(res, 429, 'Daily code-creation limit reached')

    const adminClient = createAdminClient()
    if (!getConfiguredSupabaseConfig() || !adminClient) {
      return jsonError(res, 503, 'Creator database is not configured')
    }

    try {
      const body = (req.body ?? {}) as CreateBody
      const code = await generateUniqueCode(async (c) => referralCodeExists(adminClient, c))
      const row = await insertReferralCode(adminClient, {
        code,
        creator_user_id: authed.userId,
        venue_id: body.venue_id ?? null,
        discount_cents:
          typeof body.discount_cents === 'number' ? body.discount_cents : null,
        valid_from: new Date().toISOString(),
        valid_to: body.valid_to ?? null,
        max_uses: typeof body.max_uses === 'number' ? body.max_uses : null,
      })
      return res.status(201).json({ data: row })
    } catch (err) {
      return jsonError(
        res,
        500,
        err instanceof Error ? err.message : 'Failed to create referral code',
      )
    }
  }

  if (req.method === 'DELETE') {
    const code =
      typeof req.query?.code === 'string' ? req.query.code : undefined
    if (!code) return jsonError(res, 400, 'code query param required')

    const adminClient = createAdminClient()
    if (!getConfiguredSupabaseConfig() || !adminClient) {
      return jsonError(res, 503, 'Creator database is not configured')
    }

    try {
      const existing = await getReferralCode(adminClient, code)
      if (!existing) return jsonError(res, 404, 'code not found')
      if (existing.creator_user_id !== authed.userId) {
        return jsonError(res, 403, 'Not your code')
      }
      const updated = await deactivateReferralCode(adminClient, code)
      return res.status(200).json({ data: updated })
    } catch (err) {
      return jsonError(
        res,
        500,
        err instanceof Error ? err.message : 'Failed to deactivate referral code',
      )
    }
  }

  return jsonError(res, 405, 'Method not allowed')
}
