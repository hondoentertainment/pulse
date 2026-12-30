/**
 * GET /api/safety/cron/check-expired
 *
 * Vercel cron entry-point. Registered in vercel.json under `crons` with schedule
 * "*\/1 * * * *" (every minute).
 *
 * Responsibilities:
 *   1. Find `safety_sessions` rows where state='active' AND expected_end_at < now().
 *      Flip them to 'alerted' and fan out SMS+push to every verified contact in
 *      the snapshot.
 *   2. Purge `safety_pings` older than 30 days.
 *   3. Purge expired OTP rows.
 *
 * Authentication: Requires `CRON_SECRET` to be configured and supplied via
 * `Authorization: Bearer <CRON_SECRET>` or `x-cron-secret`. Fails closed when
 * `CRON_SECRET` is unset or empty.
 */

import { isCronAuthorized } from '../../_lib/cron-auth.js'
import { sendPush, sendSms } from '../../_lib/notify.js'
import {
  getServiceClient,
  methodNotAllowed,
  serverError,
  setCors,
  type RequestLike,
  type ResponseLike,
} from '../../_lib/safety-server.js'

interface ContactSnapshotEntry {
  id?: string
  name?: string
  phone_e164?: string
  method?: 'sms' | 'push'
}

const PING_RETENTION_DAYS = 30

export default async function handler(req: RequestLike, res: ResponseLike): Promise<void> {
  setCors(res)
  if (req.method === 'OPTIONS') {
    res.status(200).end()
    return
  }
  if (req.method !== 'GET') {
    methodNotAllowed(res)
    return
  }

  if (!isCronAuthorized(req)) {
    res.status(401).json({ error: 'unauthorized' })
    return
  }

  const client = getServiceClient()
  if (!client) {
    res.status(200).json({ data: { ok: true, devFallback: true } })
    return
  }

  const nowIso = new Date().toISOString()

  // 1. Fetch expired sessions.
  const { data: expired, error: fetchError } = await client
    .from('safety_sessions')
    .select(
      'id, user_id, kind, contacts_snapshot, last_location_lat, last_location_lng, destination_label',
    )
    .lt('expected_end_at', nowIso)
    .eq('state', 'active')
    .limit(50)

  if (fetchError) {
    console.error('[safety-cron] expired session lookup failed', fetchError.message)
    serverError(res, fetchError.message)
    return
  }

  const notified: Array<{ sessionId: string; count: number }> = []

  for (const session of expired ?? []) {
    const contacts = Array.isArray(session.contacts_snapshot)
      ? (session.contacts_snapshot as ContactSnapshotEntry[])
      : []
    const lat = session.last_location_lat
    const lng = session.last_location_lng
    const mapLink = lat != null && lng != null
      ? ` Last known location: https://maps.google.com/?q=${lat},${lng}`
      : ''
    const smsBody = `Pulse Safety Alert: a friend's safe-walk timer expired without check-in.${mapLink}`

    const results = await Promise.all(
      contacts.map(async contact => {
        if (contact.method === 'push' && contact.id) {
          const r = await sendPush({
            userId: contact.id,
            title: 'Pulse Safety Alert',
            body: smsBody,
            data: { sessionId: session.id },
          })
          return { contactId: contact.id, ok: r.ok, provider: r.provider }
        }
        if (contact.phone_e164) {
          const r = await sendSms({ to: contact.phone_e164, body: smsBody })
          return { contactId: contact.id, ok: r.ok, provider: r.provider }
        }
        return { contactId: contact.id, ok: false, provider: 'log-only' as const }
      }),
    )

    await Promise.all([
      client
        .from('safety_sessions')
        .update({
          state: 'alerted',
          contacts_notified: results.map(r => ({ ...r, at: nowIso })),
          updated_at: nowIso,
        })
        .eq('id', session.id),
      client.from('safety_audit').insert({
        session_id: session.id,
        user_id: session.user_id,
        event: 'auto_alert_expired',
        metadata: { notified: results },
      }),
    ])

    notified.push({ sessionId: session.id, count: results.length })
  }

  // 2. Purge old pings.
  const purgeCutoff = new Date(Date.now() - PING_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString()
  await client.from('safety_pings').delete().lt('created_at', purgeCutoff)

  // 3. Purge expired OTPs.
  await client.from('contact_verification_codes').delete().lt('expires_at', nowIso)

  res.status(200).json({
    data: {
      ok: true,
      at: nowIso,
      expiredHandled: notified.length,
      details: notified,
    },
  })
}
