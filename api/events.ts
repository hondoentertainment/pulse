import { verifySupabaseJwt } from './_lib/auth.js'
import {
  badRequest,
  handleOptions,
  methodNotAllowed,
  readJson,
  setCors,
  tooManyRequests,
  unauthorized,
  type RequestLike,
  type ResponseLike,
} from './_lib/http.js'
import { clientKey, rateLimit } from './_lib/rate-limit.js'
import { asString, isPlainObject } from './_lib/validate.js'

type EventPayload = {
  id: string
  venueId: string
  title: string
  category?: string
  startTime: string
  endTime?: string
}

const MAX_STORE_ITEMS = 200
const POST_RATE_LIMIT = 30
const POST_RATE_WINDOW_MS = 60_000

declare global {
  var __eventsApiStore: EventPayload[] | undefined
}

const getStore = (): EventPayload[] => {
  if (!globalThis.__eventsApiStore) {
    globalThis.__eventsApiStore = []
  }
  return globalThis.__eventsApiStore
}

const parseEventPayload = (value: unknown): EventPayload | null => {
  if (!isPlainObject(value)) return null

  const id = asString(value.id, 1, 128)
  const venueId = asString(value.venueId, 1, 128)
  const title = asString(value.title, 1, 200)
  const startTime = asString(value.startTime, 1, 64)
  if (!id || !venueId || !title || !startTime) return null

  const payload: EventPayload = { id, venueId, title, startTime }

  if (value.category !== undefined) {
    const category = asString(value.category, 1, 64)
    if (!category) return null
    payload.category = category
  }

  if (value.endTime !== undefined) {
    const endTime = asString(value.endTime, 1, 64)
    if (!endTime) return null
    payload.endTime = endTime
  }

  return payload
}

export default async function handler(req: RequestLike, res: ResponseLike): Promise<void> {
  setCors(res)

  if (handleOptions(req, res)) {
    return
  }

  const store = getStore()

  if (req.method === 'GET') {
    res.status(200).json({ data: store.slice(-MAX_STORE_ITEMS) })
    return
  }

  if (req.method === 'POST') {
    const auth = await verifySupabaseJwt(req)
    if (!auth.ok || !auth.user) {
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

    store.push(payload)
    if (store.length > MAX_STORE_ITEMS) {
      store.splice(0, store.length - MAX_STORE_ITEMS)
    }

    res.status(201).json({ data: payload })
    return
  }

  methodNotAllowed(res, ['GET', 'POST', 'OPTIONS'])
}
