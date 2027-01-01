import "jsr:@supabase/functions-js/edge-runtime.d.ts"

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-webhook-secret',
}

type AllowedLivePulsePayload = {
  venueId: string
  venueName: string
  caption?: string
  energyRating?: string
  lat?: number
  lng?: number
  pulseId?: string
}

function jsonResponse(body: Record<string, unknown>, status: number, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json', ...extraHeaders },
    status,
  })
}

async function timingSafeEqualSecret(provided: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder()
  const keyMaterial = crypto.getRandomValues(new Uint8Array(32))
  const hmacKey = await crypto.subtle.importKey(
    'raw',
    keyMaterial,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const [providedSig, expectedSig] = await Promise.all([
    crypto.subtle.sign('HMAC', hmacKey, encoder.encode(provided)),
    crypto.subtle.sign('HMAC', hmacKey, encoder.encode(expected)),
  ])
  const providedBytes = new Uint8Array(providedSig)
  const expectedBytes = new Uint8Array(expectedSig)
  let diff = providedBytes.length ^ expectedBytes.length
  for (let i = 0; i < providedBytes.length; i += 1) {
    diff |= providedBytes[i] ^ expectedBytes[i]
  }
  return diff === 0
}

function parseAllowedPayload(raw: unknown): AllowedLivePulsePayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const record = raw as Record<string, unknown>
  const venueId = typeof record.venueId === 'string' ? record.venueId.trim() : ''
  const venueName = typeof record.venueName === 'string' ? record.venueName.trim() : ''
  if (!venueId || !venueName) {
    return null
  }

  const payload: AllowedLivePulsePayload = { venueId, venueName }
  if (typeof record.caption === 'string') payload.caption = record.caption
  if (typeof record.energyRating === 'string') payload.energyRating = record.energyRating
  if (typeof record.lat === 'number' && Number.isFinite(record.lat) && record.lat >= -90 && record.lat <= 90) {
    payload.lat = record.lat
  }
  if (typeof record.lng === 'number' && Number.isFinite(record.lng) && record.lng >= -180 && record.lng <= 180) {
    payload.lng = record.lng
  }
  if (typeof record.pulseId === 'string' && record.pulseId.trim().length > 0) {
    payload.pulseId = record.pulseId.trim()
  }
  return payload
}

/**
 * Optional Database Webhook / HTTP target for live-pulse fan-out.
 * Prefer POST /api/push/notify-live from the Vercel API when a pulse is created.
 * Requires PULSE_WEBHOOK_SECRET (or NOTIFY_LIVE_WEBHOOK_SECRET) via x-webhook-secret.
 * Missing VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY is an honest no-op after auth succeeds.
 */
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, { Allow: 'POST, OPTIONS' })
  }

  const webhookSecret = (
    Deno.env.get('PULSE_WEBHOOK_SECRET') ||
    Deno.env.get('NOTIFY_LIVE_WEBHOOK_SECRET') ||
    ''
  ).trim()
  if (!webhookSecret) {
    return jsonResponse({ error: 'Webhook secret not configured' }, 500)
  }

  const providedSecret = req.headers.get('x-webhook-secret')
  if (!providedSecret || !(await timingSafeEqualSecret(providedSecret, webhookSecret))) {
    return jsonResponse({ error: 'Unauthorized' }, 401)
  }

  const publicKey = Deno.env.get('VAPID_PUBLIC_KEY')
  const privateKey = Deno.env.get('VAPID_PRIVATE_KEY')
  if (!publicKey || !privateKey) {
    return jsonResponse({
      attempted: false,
      sent: 0,
      reason: 'missing_vapid',
    }, 200)
  }

  const apiBase = Deno.env.get('PULSE_API_BASE_URL') || Deno.env.get('SITE_URL')
  if (!apiBase) {
    return jsonResponse({
      attempted: false,
      sent: 0,
      reason: 'missing_api_base',
    }, 200)
  }

  let rawBody: unknown
  try {
    rawBody = await req.json()
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400)
  }

  const payload = parseAllowedPayload(rawBody)
  if (!payload) {
    return jsonResponse({ error: 'venueId and venueName are required' }, 400)
  }

  const res = await fetch(`${apiBase.replace(/\/$/, '')}/api/push/notify-live`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-webhook-secret': webhookSecret,
    },
    body: JSON.stringify(payload),
  })

  const json = await res.json().catch(() => ({}))
  return new Response(JSON.stringify(json), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    status: res.ok ? 200 : res.status,
  })
})
