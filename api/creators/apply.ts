/**
 * POST /api/creators/apply
 *
 * Authenticated user submits a verification request with social links and
 * content samples.  Creates a creator_verification_requests row in the
 * 'pending' state.  If the user does not yet have a creator_profiles row
 * we also create one at tier='creator'.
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
  ensureCreatorProfile,
  insertVerificationRequest,
} from './_store.js'
import {
  createAdminClient,
  createUserClient,
  getConfiguredSupabaseConfig,
} from '../_lib/supabase-server.js'

type ApplyBody = {
  handle?: string
  bio?: string
  niche?: string
  social_links?: unknown
  content_samples?: unknown
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string')
}

export default async function handler(req: RequestLike, res: ResponseLike) {
  setCors(res)
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return jsonError(res, 405, 'Method not allowed')

  const authed = requireAuth(req, res)
  if (!authed) return

  const rl = rateLimit(`apply:${authed.userId}`, 3, 24 * 60 * 60 * 1000)
  if (!rl.allowed) return jsonError(res, 429, 'Too many apply attempts')

  const body = (req.body ?? {}) as ApplyBody
  if (!body.handle || typeof body.handle !== 'string' || body.handle.length < 3) {
    return jsonError(res, 400, 'handle is required (min 3 chars)')
  }
  if (!isStringArray(body.social_links) || body.social_links.length === 0) {
    return jsonError(res, 400, 'social_links must be a non-empty string array')
  }
  if (!isStringArray(body.content_samples)) {
    return jsonError(res, 400, 'content_samples must be a string array')
  }

  const adminClient = createAdminClient()
  if (!getConfiguredSupabaseConfig() || !adminClient) {
    return jsonError(res, 503, 'Creator database is not configured')
  }

  try {
    // creator_profiles inserts are restricted to admin/service role by RLS.
    await ensureCreatorProfile(adminClient, {
      user_id: authed.userId,
      handle: body.handle,
      bio: body.bio ?? null,
      niche: body.niche ?? null,
    })

    // creator_verification_requests allows authenticated self-insert under RLS.
    const userClient = createUserClient(authed.token)
    const row = await insertVerificationRequest(userClient, {
      user_id: authed.userId,
      submitted_social_links: body.social_links,
      submitted_content_samples: body.content_samples,
    })

    res.status(201).json({ data: row })
  } catch (err) {
    jsonError(
      res,
      500,
      err instanceof Error ? err.message : 'Failed to submit creator application',
    )
  }
}
