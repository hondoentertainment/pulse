/**
 * POST /api/video/report
 *
 * Creates a row in `video_reports` that the moderation queue consumes.
 * Rate-limited per reporter (3 reports/hour) so we don't accept an
 * abusive flood of reports.
 */

import {
  badRequest,
  created,
  getAuthUserId,
  handlePreflight,
  methodNotAllowed,
  serverError,
  setCors,
  tooManyRequests,
  unauthorized,
  type RequestLike,
  type ResponseLike,
} from '../_lib/http.js'
import { extractBearer } from '../_lib/auth.js'
import { assertWriteRateLimit } from '../_lib/rate-limit.js'
import { insertVideoReport, type VideoReportRow } from '../_lib/store.js'
import { getConfiguredSupabaseConfig } from '../_lib/supabase-server.js'

const VALID_REASONS: VideoReportRow['reason'][] = [
  'copyrighted_audio',
  'nsfw',
  'minor_in_frame',
  'harassment',
  'spam',
  'misinformation',
  'other',
]

type ReportBody = {
  pulseId?: unknown
  reason?: unknown
  note?: unknown
}

export default async function handler(req: RequestLike, res: ResponseLike): Promise<void> {
  if (handlePreflight(req, res)) return
  setCors(res)

  if (req.method !== 'POST') {
    methodNotAllowed(res)
    return
  }

  const userId = getAuthUserId(req)
  const token = extractBearer(req)
  if (!userId || !token) {
    unauthorized(res)
    return
  }

  if (!getConfiguredSupabaseConfig()) {
    res.status(503).json({ error: 'Moderation storage is not configured' })
    return
  }

  const body = (req.body ?? {}) as ReportBody
  if (typeof body.pulseId !== 'string' || body.pulseId.length === 0) {
    badRequest(res, 'pulseId required')
    return
  }
  if (
    typeof body.reason !== 'string' ||
    !(VALID_REASONS as string[]).includes(body.reason)
  ) {
    badRequest(res, `reason must be one of: ${VALID_REASONS.join(', ')}`)
    return
  }

  const note =
    typeof body.note === 'string' && body.note.length > 0 ? body.note.slice(0, 500) : null

  const rl = await assertWriteRateLimit(token, 'video_report', 3, 3_600_000)
  if (!rl.allowed) {
    tooManyRequests(res, rl.retryAfterSeconds)
    return
  }

  try {
    const row = await insertVideoReport(
      {
        pulseId: body.pulseId,
        reporterUserId: userId,
        reason: body.reason as VideoReportRow['reason'],
        note,
      },
      token,
    )
    created(res, { report: row })
  } catch (err) {
    serverError(res, err)
  }
}
