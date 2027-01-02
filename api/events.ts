import { extractBearer, verifySupabaseJwt } from './_lib/auth.js'
import {
  badRequest,
  forbidden,
  handleOptions,
  methodNotAllowed,
  readJson,
  serverError,
  setCors,
  tooManyRequests,
  unauthorized,
  type RequestLike,
  type ResponseLike,
} from './_lib/http.js'
import { clientKey, rateLimit } from './_lib/rate-limit.js'
import {
  createAnonClient,
  createUserClient,
  getConfiguredSupabaseConfig,
} from './_lib/supabase-server.js'
import { asString, isPlainObject } from './_lib/validate.js'

export type EventPayload = {
  id: string
  venueId: string
  title: string
  category?: string
  startTime: string
  endTime?: string
}

type DbEventRow = {
  id: string
  venue_id: string
  title: string
  category?: string | null
  date?: string | null
  starts_at?: string | null
  ends_at?: string | null
}

const MAX_EVENTS_LIMIT = 200
const POST_RATE_LIMIT = 30
const POST_RATE_WINDOW_MS = 60_000
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const parseEventPayload = (value: unknown): EventPayload | null => {
  if (!isPlainObject(value)) return null

  const id = asString(value.id, 1, 128)
  const venueId = asString(value.venueId, 1, 128)
  const title = asString(value.title, 1, 200)
  const startTime = asString(value.startTime, 1, 64)
  if (!id || !venueId || !title || !startTime) return null

  const parsedStart = new Date(startTime)
  if (!Number.isFinite(parsedStart.getTime())) return null

  const payload: EventPayload = { id, venueId, title, startTime }

  if (value.category !== undefined) {
    const category = asString(value.category, 1, 64)
    if (!category) return null
    payload.category = category
  }

  if (value.endTime !== undefined) {
    const endTime = asString(value.endTime, 1, 64)
    if (!endTime) return null
    const parsedEnd = new Date(endTime)
    if (!Number.isFinite(parsedEnd.getTime())) return null
    payload.endTime = endTime
  }

  return payload
}

const mapDbRowToEventPayload = (row: DbEventRow): EventPayload => {
  const mapped: EventPayload = {
    id: row.id,
    venueId: row.venue_id,
    title: row.title,
    startTime: row.starts_at ?? (row.date ? `${row.date}T00:00:00.000Z` : ''),
  }
  if (row.category) mapped.category = row.category
  if (row.ends_at) mapped.endTime = row.ends_at
  return mapped
}

export default async function handler(req: RequestLike, res: ResponseLike): Promise<void> {
  setCors(res)

  if (handleOptions(req, res)) {
    return
  }

  if (req.method === 'GET') {
    if (!getConfiguredSupabaseConfig()) {
      res.status(503).json({ error: 'Events database is not configured' })
      return
    }

    try {
      const client = createAnonClient()
      const { data, error } = await client
        .from('events')
        .select('id, venue_id, title, category, date, starts_at, ends_at')
        .in('status', ['published', 'sold_out'])
        .is('deleted_at', null)
        .order('starts_at', { ascending: true })
        .limit(MAX_EVENTS_LIMIT)

      if (error) {
        serverError(res, error.message)
        return
      }

      const events = ((data ?? []) as DbEventRow[]).map(mapDbRowToEventPayload)
      res.status(200).json({ data: events })
    } catch (err) {
      serverError(res, err)
    }
    return
  }

  if (req.method === 'POST') {
    const auth = await verifySupabaseJwt(req)
    const token = extractBearer(req)
    if (!auth.ok || !auth.user || !token) {
      unauthorized(res, auth.error ?? 'Unauthorized')
      return
    }

    const rl = rateLimit(
      clientKey(req, 'events-post'),
      auth.user.id,
      POST_RATE_LIMIT,
      POST_RATE_WINDOW_MS,
    )
    if (!rl.allowed) {
      tooManyRequests(res, 'Too many event requests', rl.retryAfterSeconds)
      return
    }

    let rawBody: unknown
    try {
      rawBody = await readJson(req)
    } catch {
      badRequest(res, 'Invalid event payload')
      return
    }

    const payload = parseEventPayload(rawBody)
    if (!payload) {
      badRequest(res, 'Invalid event payload')
      return
    }

    if (!getConfiguredSupabaseConfig()) {
      res.status(503).json({ error: 'Events database is not configured' })
      return
    }

    const start = new Date(payload.startTime)
    const dateKey = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}-${String(start.getUTCDate()).padStart(2, '0')}`

    const insertRow: Record<string, unknown> = {
      venue_id: payload.venueId,
      title: payload.title,
      category: payload.category ?? null,
      date: dateKey,
      starts_at: start.toISOString(),
      ends_at: payload.endTime ? new Date(payload.endTime).toISOString() : null,
      status: 'published',
    }
    if (UUID_REGEX.test(payload.id)) {
      insertRow.id = payload.id
    }

    try {
      const client = createUserClient(token)
      const { data, error } = await client
        .from('events')
        .insert(insertRow)
        .select('id, venue_id, title, category, date, starts_at, ends_at')
        .single()

      if (error) {
        if (error.code === '42501') {
          forbidden(res, 'Venue staff or verified owner access required to create events')
          return
        }
        serverError(res, error.message)
        return
      }

      if (!data) {
        serverError(res, 'Failed to persist event')
        return
      }

      res.status(201).json({ data: mapDbRowToEventPayload(data as DbEventRow) })
    } catch (err) {
      serverError(res, err)
    }
    return
  }

  methodNotAllowed(res, ['GET', 'POST', 'OPTIONS'])
}
