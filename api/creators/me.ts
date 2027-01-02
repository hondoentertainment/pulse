/**
 * GET /api/creators/me
 *
 * Returns the authenticated user's creator_profile plus lifetime stats
 * aggregated from referral_attributions.
 */
import {
  RequestLike,
  ResponseLike,
  setCors,
  requireAuth,
  jsonError,
} from './_shared.js'
import {
  getCreatorProfile,
  listAttributionsForCodes,
  listReferralCodesForCreator,
} from './_store.js'
import {
  createUserClient,
  getConfiguredSupabaseConfig,
} from '../_lib/supabase-server.js'

export default async function handler(req: RequestLike, res: ResponseLike) {
  setCors(res)
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'GET') return jsonError(res, 405, 'Method not allowed')

  const authed = requireAuth(req, res)
  if (!authed) return

  if (!getConfiguredSupabaseConfig()) {
    return jsonError(res, 503, 'Creator database is not configured')
  }

  try {
    const userClient = createUserClient(authed.token)
    const [profile, codes] = await Promise.all([
      getCreatorProfile(userClient, authed.userId),
      listReferralCodesForCreator(userClient, authed.userId),
    ])

    const attributions = await listAttributionsForCodes(
      userClient,
      codes.map((c) => c.code),
    )

    const heldCents = attributions
      .filter((a) => a.status === 'held')
      .reduce((s, a) => s + a.commission_cents, 0)
    const paidCents = attributions
      .filter((a) => a.status === 'paid')
      .reduce((s, a) => s + a.commission_cents, 0)
    const pendingCount = attributions.filter((a) => a.status === 'pending').length
    const totalAttributions = attributions.length

    res.status(200).json({
      data: {
        profile,
        stats: {
          lifetime_earnings_cents: heldCents + paidCents,
          held_cents: heldCents,
          paid_cents: paidCents,
          pending_attributions: pendingCount,
          total_attributions: totalAttributions,
          active_codes: codes.filter((c) => c.is_active).length,
        },
      },
    })
  } catch (err) {
    jsonError(
      res,
      500,
      err instanceof Error ? err.message : 'Failed to load creator profile',
    )
  }
}
