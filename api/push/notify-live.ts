/**
 * POST /api/push/notify-live
 * Fan out a live pulse to followed-venue / nearby Web Push subscribers.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import {
  fail,
  getHeader,
  handlePreflight,
  methodNotAllowed,
  ok,
  type RequestLike,
  type ResponseLike,
} from '../_lib/http.js'
import { requireAuth } from '../_lib/auth.js'
import { asString, isPlainObject } from '../_lib/validate.js'
import { notifyLivePulse } from '../_lib/web-push-live.js'

function verifyWebhookSecret(provided: string, expected: string): boolean {
  const key = randomBytes(32)
  const providedDigest = createHmac('sha256', key).update(provided).digest()
  const expectedDigest = createHmac('sha256', key).update(expected).digest()
  return timingSafeEqual(providedDigest, expectedDigest)
}

export default async function handler(req: RequestLike, res: ResponseLike): Promise<void> {
  if (handlePreflight(req, res)) return
  if (req.method !== 'POST') {
    methodNotAllowed(res, ['POST'])
    return
  }

  const providedWebhookSecret = getHeader(req, 'x-webhook-secret')
  let authorUserId: string | null = null

  if (providedWebhookSecret !== undefined) {
    const expectedWebhookSecret = (
      process.env.PULSE_WEBHOOK_SECRET ||
      process.env.NOTIFY_LIVE_WEBHOOK_SECRET ||
      ''
    ).trim()
    if (
      !providedWebhookSecret ||
      !expectedWebhookSecret ||
      !verifyWebhookSecret(providedWebhookSecret, expectedWebhookSecret)
    ) {
      fail(res, 401, 'invalid_webhook_secret', 'Invalid webhook secret')
      return
    }
  } else {
    const auth = requireAuth(req)
    if (!auth.ok) {
      fail(res, auth.status, auth.code, auth.message)
      return
    }
    authorUserId = auth.context.userId
  }

  if (!isPlainObject(req.body)) {
    fail(res, 400, 'invalid_body', 'Request body must be a JSON object')
    return
  }

  const venueId = asString(req.body.venueId, 1, 128)
  const venueName = asString(req.body.venueName, 1, 200)
  if (!venueId || !venueName) {
    fail(res, 400, 'invalid_input', 'venueId and venueName are required')
    return
  }

  const caption = typeof req.body.caption === 'string' ? req.body.caption : undefined
  const energyRating = typeof req.body.energyRating === 'string' ? req.body.energyRating : undefined
  const pulseId = asString(req.body.pulseId, 1, 128) ?? undefined
  const lat = typeof req.body.lat === 'number' && Number.isFinite(req.body.lat) ? req.body.lat : undefined
  const lng = typeof req.body.lng === 'number' && Number.isFinite(req.body.lng) ? req.body.lng : undefined

  const result = await notifyLivePulse({
    venueId,
    venueName,
    caption,
    energyRating,
    pulseId,
    authorUserId,
    venueLocation: lat !== undefined && lng !== undefined ? { lat, lng } : null,
  })

  ok(res, { notify: result })
}
