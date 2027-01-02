/**
 * GET /api/video/feed?cursor=&limit=&lat=&lng=
 *
 * Returns a paginated, composite-scored feed of video pulses. Cache-Control is
 * set to 30s to let the CDN absorb load — the cursor is already in the URL so
 * successive pages each get their own cache key.
 */

import {
  badRequest,
  handlePreflight,
  methodNotAllowed,
  ok,
  parseQueryFloat,
  parseQueryInt,
  serverError,
  type RequestLike,
  type ResponseLike,
  setCors,
} from '../_lib/http.js'
import { listActiveVideoPulses } from '../_lib/store.js'
import { getConfiguredSupabaseConfig } from '../_lib/supabase-server.js'
import { rankCandidates } from '../_lib/video-feed-scoring.js'

const MAX_LIMIT = 20
const DEFAULT_LIMIT = 10
const CACHE_SECONDS = 30

export default async function handler(req: RequestLike, res: ResponseLike): Promise<void> {
  if (handlePreflight(req, res)) return
  setCors(res)

  if (req.method !== 'GET') {
    methodNotAllowed(res)
    return
  }

  if (!getConfiguredSupabaseConfig()) {
    res.status(503).json({ error: 'Video feed storage is not configured' })
    return
  }

  const query = req.query ?? {}
  const limit = parseQueryInt(query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT)
  const cursor = typeof query.cursor === 'string' ? query.cursor : null
  const lat = parseQueryFloat(query.lat)
  const lng = parseQueryFloat(query.lng)

  if (lat !== null && (lat < -90 || lat > 90)) {
    badRequest(res, 'Invalid lat')
    return
  }
  if (lng !== null && (lng < -180 || lng > 180)) {
    badRequest(res, 'Invalid lng')
    return
  }

  let all
  try {
    all = await listActiveVideoPulses()
  } catch (err) {
    serverError(res, err)
    return
  }

  const ranked = rankCandidates(all, { viewerLat: lat, viewerLng: lng })

  // Cursor is the id of the last item the client saw. We skip past it.
  let startIndex = 0
  if (cursor) {
    const foundAt = ranked.findIndex((r) => r.candidate.id === cursor)
    if (foundAt >= 0) startIndex = foundAt + 1
  }

  const page = ranked.slice(startIndex, startIndex + limit)
  const nextCursor = page.length === limit ? page[page.length - 1].candidate.id : null

  const items = page.map((scored) => ({
    ...scored.candidate,
    score: scored.score,
    components: scored.components,
  }))

  res.setHeader('Cache-Control', `s-maxage=${CACHE_SECONDS}, stale-while-revalidate=${CACHE_SECONDS}`)
  ok(res, { items, nextCursor, hasMore: nextCursor !== null })
}
