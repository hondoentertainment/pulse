/**
 * POST /api/video/upload-url
 *
 * Returns a short-TTL signed upload URL for Supabase Storage `pulse-videos`.
 * In production this calls `supabase.storage.from('pulse-videos').createSignedUploadUrl(...)`.
 * In dev/test we return a synthetic URL so the client flow can be exercised
 * without a live Supabase project.
 *
 * Body: { filename, mime, bytes }
 *   filename: string — client-chosen; scoped under the caller's user folder
 *   mime:     'video/mp4' | 'video/webm' | 'video/quicktime'
 *   bytes:    number — used for server-side size-cap validation
 */

import {
  badRequest,
  created,
  handlePreflight,
  methodNotAllowed,
  setCors,
  tooManyRequests,
  unauthorized,
  getAuthUserId,
  type RequestLike,
  type ResponseLike,
} from '../_lib/http.js'
import { extractBearer } from '../_lib/auth.js'
import { assertWriteRateLimit } from '../_lib/rate-limit.js'
import { createUserClient, getConfiguredSupabaseConfig } from '../_lib/supabase-server.js'

const ALLOWED_MIME = ['video/mp4', 'video/webm', 'video/quicktime'] as const
const MAX_BYTES = 50 * 1024 * 1024 // 50 MB
const SIGNED_URL_TTL_SECONDS = 300 // 5 min

type UploadUrlBody = {
  filename?: unknown
  mime?: unknown
  bytes?: unknown
}

function isValid(body: UploadUrlBody): body is {
  filename: string
  mime: (typeof ALLOWED_MIME)[number]
  bytes: number
} {
  if (!body || typeof body !== 'object') return false
  if (typeof body.filename !== 'string' || body.filename.length === 0) return false
  if (typeof body.mime !== 'string' || !(ALLOWED_MIME as readonly string[]).includes(body.mime)) {
    return false
  }
  if (typeof body.bytes !== 'number' || !Number.isFinite(body.bytes) || body.bytes <= 0) {
    return false
  }
  if (body.bytes > MAX_BYTES) return false
  return true
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 128)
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
    res.status(503).json({ error: 'Video storage is not configured' })
    return
  }

  const limit = await assertWriteRateLimit(token, 'video_upload', 10, 3_600_000)
  if (!limit.allowed) {
    tooManyRequests(res, limit.retryAfterSeconds)
    return
  }

  const body = (req.body ?? {}) as UploadUrlBody
  if (!isValid(body)) {
    badRequest(res, 'Invalid upload request (filename, mime in [video/mp4,video/webm,video/quicktime], bytes <= 52428800)')
    return
  }

  // Object key lives under the user's folder so the storage RLS allows the
  // insert. `Date.now()` prefix prevents clobbering if the client resubmits.
  const cleanName = sanitizeFilename(body.filename)
  const objectKey = `${userId}/${Date.now()}-${cleanName}`

  const client = createUserClient(token)
  const { data, error } = await client.storage
    .from('pulse-videos')
    .createSignedUploadUrl(objectKey)

  if (error || !data?.signedUrl) {
    res.status(500).json({
      error: error?.message ?? 'Failed to create signed upload URL',
    })
    return
  }

  created(res, {
    bucket: 'pulse-videos',
    path: data.path ?? objectKey,
    signedUrl: data.signedUrl,
    token: data.token ?? null,
    mime: body.mime,
    maxBytes: MAX_BYTES,
    expiresAt: new Date(Date.now() + SIGNED_URL_TTL_SECONDS * 1000).toISOString(),
  })
}
