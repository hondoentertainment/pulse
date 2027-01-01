/**
 * POST /api/safety/session/start
 *
 * Body:
 *   kind: 'safe_walk' | 'share_night' | 'panic'
 *   expectedDurationMinutes?: number      (default 20 for safe_walk)
 *   destination?: {
 *     venueId?: string
 *     lat?: number
 *     lng?: number
 *     label?: string
 *   }
 *   contactIds?: string[]                 (UUIDs of verified emergency_contacts owned by caller)
 *   contacts?: Array<{ id: string }>      (legacy; only `id` is read, other fields ignored)
 *   notes?: string
 */

import {
  authenticate,
  badRequest,
  consumeRateLimitToken,
  getServiceClient,
  methodNotAllowed,
  readJsonBody,
  serverError,
  setCors,
  unauthorized,
  type RequestLike,
  type ResponseLike,
} from '../../_lib/safety-server.js'
import {
  asEnum,
  asInteger,
  asNumber,
  asString,
  asUuid,
  isPlainObject,
} from '../../_lib/validate.js'

const KINDS = ['safe_walk', 'share_night', 'panic'] as const
type Kind = (typeof KINDS)[number]

type Method = 'sms' | 'push'

const MAX_DURATION_MINUTES = 8 * 60 // 8 hours absolute ceiling
const DEFAULT_DURATION_MINUTES = 20
const MAX_CONTACTS = 20
const MAX_NOTES_LEN = 500
const MAX_LABEL_LEN = 200

interface ContactSnapshotEntry {
  id: string
  phone_e164: string
  name: string
  method: Method
}

interface StartBody {
  kind: Kind
  expectedDurationMinutes: number
  destination?: {
    venueId?: string
    lat?: number
    lng?: number
    label?: string
  }
  contactIds: string[]
  notes?: string
}

function validate(
  body: unknown,
): { ok: true; value: StartBody } | { ok: false; error: string } {
  if (!isPlainObject(body)) return { ok: false, error: 'body-not-object' }

  const kind = asEnum<Kind>(body.kind, KINDS)
  if (!kind) return { ok: false, error: 'invalid-kind' }

  let expectedDurationMinutes = DEFAULT_DURATION_MINUTES
  if (body.expectedDurationMinutes !== undefined) {
    const parsed = asInteger(body.expectedDurationMinutes, {
      min: 1,
      max: MAX_DURATION_MINUTES,
    })
    if (parsed === null) return { ok: false, error: 'invalid-duration' }
    expectedDurationMinutes = parsed
  }

  let destination: StartBody['destination']
  if (body.destination !== undefined && body.destination !== null) {
    if (!isPlainObject(body.destination)) return { ok: false, error: 'invalid-destination' }
    const dest: StartBody['destination'] = {}
    if (body.destination.venueId !== undefined) {
      const v = asString(body.destination.venueId, 1, 128)
      if (!v) return { ok: false, error: 'invalid-destination-venueId' }
      dest.venueId = v
    }
    if (body.destination.lat !== undefined) {
      const lat = asNumber(body.destination.lat, { min: -90, max: 90 })
      if (lat === null) return { ok: false, error: 'invalid-destination-lat' }
      dest.lat = lat
    }
    if (body.destination.lng !== undefined) {
      const lng = asNumber(body.destination.lng, { min: -180, max: 180 })
      if (lng === null) return { ok: false, error: 'invalid-destination-lng' }
      dest.lng = lng
    }
    if (body.destination.label !== undefined) {
      const l = asString(body.destination.label, 1, MAX_LABEL_LEN)
      if (!l) return { ok: false, error: 'invalid-destination-label' }
      dest.label = l
    }
    destination = dest
  }

  const contactIdSet = new Set<string>()
  if (body.contactIds !== undefined) {
    if (!Array.isArray(body.contactIds)) return { ok: false, error: 'invalid-contact-ids' }
    if (body.contactIds.length > MAX_CONTACTS) return { ok: false, error: 'too-many-contacts' }
    for (const raw of body.contactIds) {
      const id = asUuid(raw)
      if (!id) return { ok: false, error: 'invalid-contact-id' }
      contactIdSet.add(id)
    }
  }
  if (body.contacts !== undefined) {
    if (!Array.isArray(body.contacts)) return { ok: false, error: 'invalid-contacts' }
    if (body.contacts.length > MAX_CONTACTS) return { ok: false, error: 'too-many-contacts' }
    for (const raw of body.contacts) {
      if (!isPlainObject(raw)) return { ok: false, error: 'invalid-contact-entry' }
      // Backward compatibility: only extract `id`; ignore client-supplied
      // `phone_e164`, `name`, and `method` values.
      const id = asUuid(raw.id)
      if (!id) return { ok: false, error: 'invalid-contact-entry' }
      contactIdSet.add(id)
    }
  }
  if (contactIdSet.size > MAX_CONTACTS) {
    return { ok: false, error: 'too-many-contacts' }
  }
  const contactIds = Array.from(contactIdSet)

  let notes: string | undefined
  if (body.notes !== undefined && body.notes !== null) {
    const n = asString(body.notes, 1, MAX_NOTES_LEN)
    if (!n) return { ok: false, error: 'invalid-notes' }
    notes = n
  }

  return {
    ok: true,
    value: { kind, expectedDurationMinutes, destination, contactIds, notes },
  }
}

export default async function handler(req: RequestLike, res: ResponseLike): Promise<void> {
  setCors(res)
  if (req.method === 'OPTIONS') {
    res.status(200).end()
    return
  }
  if (req.method !== 'POST') {
    methodNotAllowed(res)
    return
  }

  const userId = await authenticate(req)
  if (!userId) {
    unauthorized(res)
    return
  }

  // 10 session creates per hour per user (burst 3). Protects against a stuck
  // client spamming new sessions and against stolen-token session flooding.
  const limit = consumeRateLimitToken(`safety:session-start:${userId}`, {
    maxTokens: 3,
    refillPerSecond: 10 / 3600,
  })
  if (!limit.allowed) {
    res.status(429).json({ error: 'rate-limited', retryAfterMs: limit.retryAfterMs })
    return
  }

  const parsed = validate(readJsonBody(req))
  if (!parsed.ok) {
    badRequest(res, parsed.error)
    return
  }
  const body = parsed.value

  const startsAt = new Date()
  const expectedEndAt = new Date(
    startsAt.getTime() + body.expectedDurationMinutes * 60_000,
  )
  const initialState = body.kind === 'panic' ? 'alerted' : 'active'

  const client = getServiceClient()
  if (!client) {
    // Dev / missing-env fallback: echo back a synthetic row so the client UX
    // works end-to-end without Supabase configured. Never echo untrusted
    // client-supplied contact details.
    res.status(201).json({
      data: {
        id: `dev-${Date.now()}`,
        user_id: userId,
        kind: body.kind,
        state: initialState,
        starts_at: startsAt.toISOString(),
        expected_end_at: expectedEndAt.toISOString(),
        destination_venue_id: body.destination?.venueId ?? null,
        destination_lat: body.destination?.lat ?? null,
        destination_lng: body.destination?.lng ?? null,
        destination_label: body.destination?.label ?? null,
        contacts_snapshot: [],
      },
      devFallback: true,
    })
    return
  }

  let contactsSnapshot: ContactSnapshotEntry[] = []
  if (body.contactIds.length > 0) {
    const { data: verifiedRows, error: contactsError } = await client
      .from('emergency_contacts')
      .select('id, name, phone_e164, preferred_contact_method, verified_at')
      .eq('user_id', userId)
      .in('id', body.contactIds)
      .not('verified_at', 'is', null)

    if (contactsError) {
      serverError(res, contactsError.message)
      return
    }

    const verifiedById = new Map<string, ContactSnapshotEntry>()
    for (const row of verifiedRows ?? []) {
      verifiedById.set(row.id, {
        id: row.id,
        name: row.name,
        phone_e164: row.phone_e164,
        method: (row.preferred_contact_method === 'push' ? 'push' : 'sms') as Method,
      })
    }

    const missingIds = body.contactIds.filter(id => !verifiedById.has(id))
    if (missingIds.length > 0) {
      badRequest(res, 'unverified-or-unknown-contacts')
      return
    }

    contactsSnapshot = body.contactIds.map(id => verifiedById.get(id)!)
  }

  const { data, error } = await client
    .from('safety_sessions')
    .insert({
      user_id: userId,
      kind: body.kind,
      state: initialState,
      starts_at: startsAt.toISOString(),
      expected_end_at: expectedEndAt.toISOString(),
      destination_venue_id: body.destination?.venueId ?? null,
      destination_lat: body.destination?.lat ?? null,
      destination_lng: body.destination?.lng ?? null,
      destination_label: body.destination?.label ?? null,
      contacts_snapshot: contactsSnapshot,
      notes: body.notes ?? null,
    })
    .select()
    .single()

  if (error) {
    serverError(res, error.message)
    return
  }

  res.status(201).json({ data })
}
