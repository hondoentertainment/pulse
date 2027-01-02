/**
 * POST /api/admin/creator-verification  (admin-only)
 *
 * Body: { request_id: string, action: 'approve' | 'reject', note?: string,
 *         tier?: 'verified' | 'elite' }
 *
 * Approves or rejects a creator_verification_requests row.  On approve,
 * flips the applicant's creator_profiles.tier to `verified` (default) or
 * `elite` and sets verified_at.
 */
import {
  RequestLike,
  ResponseLike,
  setCors,
  requireAdmin,
  jsonError,
} from '../creators/_shared.js'
import {
  getVerificationRequest,
  updateCreatorProfile,
  updateVerificationRequest,
} from '../creators/_store.js'
import {
  createUserClient,
  getConfiguredSupabaseConfig,
} from '../_lib/supabase-server.js'

type AdminBody = {
  request_id?: string
  action?: 'approve' | 'reject'
  note?: string
  tier?: 'verified' | 'elite'
}

export default async function handler(req: RequestLike, res: ResponseLike) {
  setCors(res)
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return jsonError(res, 405, 'Method not allowed')

  const admin = requireAdmin(req, res)
  if (!admin) return

  const body = (req.body ?? {}) as AdminBody
  if (!body.request_id || (body.action !== 'approve' && body.action !== 'reject')) {
    return jsonError(res, 400, 'request_id + action (approve|reject) required')
  }

  if (!getConfiguredSupabaseConfig()) {
    return jsonError(res, 503, 'Creator database is not configured')
  }

  try {
    // Admin JWT satisfies admin RLS policies on both creator_verification_requests
    // and creator_profiles.
    const adminUserClient = createUserClient(admin.token)
    const request = await getVerificationRequest(adminUserClient, body.request_id)
    if (!request) return jsonError(res, 404, 'request not found')
    if (request.review_status !== 'pending') {
      return jsonError(res, 409, 'request already resolved')
    }

    const now = new Date().toISOString()
    const updated = await updateVerificationRequest(adminUserClient, request.id, {
      review_status: body.action === 'approve' ? 'approved' : 'rejected',
      reviewed_by_user_id: admin.userId,
      review_note: body.note ?? null,
      updated_at: now,
    })

    if (body.action === 'approve') {
      await updateCreatorProfile(adminUserClient, request.user_id, {
        tier: body.tier ?? 'verified',
        verified_at: now,
        updated_at: now,
      })
    }

    res.status(200).json({ data: updated })
  } catch (err) {
    jsonError(
      res,
      500,
      err instanceof Error ? err.message : 'Failed to review creator verification',
    )
  }
}
