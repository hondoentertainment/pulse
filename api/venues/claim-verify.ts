/**
 * POST /api/venues/claim-verify
 *
 *   { action: 'confirm', token }  — confirms a single-use work-email token
 *                                   against the caller's existing auth.uid().
 *   { action: 'resend', claimId } — rate-limited reissue of a 30-minute token
 *                                   for the caller's pending claim.
 */

import {
  fail,
  handlePreflight,
  methodNotAllowed,
  ok,
  type RequestLike,
  type ResponseLike,
} from '../_lib/http.js'
import { requireAuth } from '../_lib/auth.js'
import { consume } from '../_lib/rate-limit.js'
import { createUserClient } from '../_lib/supabase-server.js'
import { asEnum, asString, isPlainObject } from '../_lib/validate.js'
import {
  CLAIM_TOKEN_TTL_MINUTES,
  buildClaimVerificationUrl,
  generateVerificationToken,
  hashVerificationToken,
  resolveAppOrigin,
  sendClaimVerificationEmail,
} from '../_lib/claim-email.js'

const ACTIONS = ['confirm', 'resend'] as const

export default async function handler(
  req: RequestLike,
  res: ResponseLike,
): Promise<void> {
  if (handlePreflight(req, res)) return
  if (req.method !== 'POST') {
    methodNotAllowed(res, ['POST'])
    return
  }

  const auth = requireAuth(req)
  if (!auth.ok) {
    fail(res, auth.status, auth.code, auth.message)
    return
  }

  if (!isPlainObject(req.body)) {
    fail(res, 400, 'invalid_body', 'Request body must be a JSON object')
    return
  }

  const action = asEnum(req.body.action, ACTIONS)
  if (!action) {
    fail(res, 400, 'invalid_input', 'action must be confirm or resend')
    return
  }

  const client = createUserClient(auth.context.token)

  if (action === 'confirm') {
    const rawToken = asString(req.body.token, 16, 256)
    if (!rawToken) {
      fail(res, 400, 'invalid_input', 'A valid verification token is required')
      return
    }

    const tokenHash = hashVerificationToken(rawToken)
    const { data, error } = await client.rpc('confirm_venue_claim_email_token', {
      p_token_hash: tokenHash,
    })

    if (error) {
      const code = (error as { code?: string }).code
      const status = code === '42501' ? 403 : code === 'P0002' ? 404 : 400
      fail(res, status, 'token_confirm_failed', error.message)
      return
    }

    ok(res, { claim: data })
    return
  }

  // action === 'resend'
  const rl = await consume(auth.context.token, 'venue_claim_resend')
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(Math.ceil(rl.retryAfterMs / 1000)))
    fail(res, 429, 'rate_limited', 'Too many verification email requests', {
      retryAfterMs: rl.retryAfterMs,
    })
    return
  }

  const claimId = asString(req.body.claimId, 1, 128)
  if (!claimId) {
    fail(res, 400, 'invalid_input', 'claimId is required')
    return
  }

  const { data: claim, error: claimError } = await client
    .from('venue_claims')
    .select('id, venue_id, user_id, status, work_email, work_email_confirmed_at')
    .eq('id', claimId)
    .eq('user_id', auth.context.userId)
    .single()

  if (claimError || !claim) {
    fail(res, 404, 'claim_not_found', 'Pending claim not found')
    return
  }

  if (claim.status !== 'pending') {
    fail(res, 400, 'invalid_claim_state', 'Only pending claims can resend verification emails')
    return
  }

  const workEmail = typeof claim.work_email === 'string' ? claim.work_email.trim().toLowerCase() : ''
  if (!workEmail) {
    fail(res, 400, 'missing_work_email', 'Add a work email to your claim first')
    return
  }

  const { rawToken, tokenHash } = generateVerificationToken()
  const tokenResult = await client.rpc('create_venue_claim_verification_token', {
    p_claim_id: claim.id,
    p_work_email: workEmail,
    p_token_hash: tokenHash,
    p_ttl_minutes: CLAIM_TOKEN_TTL_MINUTES,
  })

  if (tokenResult.error) {
    fail(res, 500, 'verification_token_failed', tokenResult.error.message)
    return
  }

  const verifyUrl = buildClaimVerificationUrl(resolveAppOrigin(req), claim.venue_id, rawToken)
  const delivery = await sendClaimVerificationEmail({
    to: workEmail,
    verifyUrl,
    expiresInMinutes: CLAIM_TOKEN_TTL_MINUTES,
  })

  ok(res, {
    sent: delivery.sent,
    expiresInMinutes: CLAIM_TOKEN_TTL_MINUTES,
  })
}
