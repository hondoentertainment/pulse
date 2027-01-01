import type { Pulse, PulseKind } from './types'
import type { DoorChip } from './door-chips'
import type { VenueEvent } from './events'
import { supabase } from './supabase'

interface ApiListResponse<T> {
  data: T[]
}

async function parseJsonSafely<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T
  } catch {
    return null
  }
}

async function getBearerHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  try {
    if (supabase.auth && typeof supabase.auth.getSession === 'function') {
      const { data } = await supabase.auth.getSession()
      if (data?.session?.access_token) {
        headers.Authorization = `Bearer ${data.session.access_token}`
      }
    }
  } catch {
    // ignore
  }
  return headers
}

export async function postPulseToApi(
  pulse: Pulse,
  userLocation?: { lat: number; lng: number } | null,
): Promise<boolean> {
  try {
    const headers = await getBearerHeaders()
    const response = await fetch('/api/pulses/create', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        venueId: pulse.venueId,
        energyRating: pulse.energyRating,
        caption: pulse.caption,
        photos: pulse.photos,
        video: pulse.video ?? null,
        hashtags: pulse.hashtags ?? [],
        crewId: pulse.crewId ?? null,
        kind: pulse.kind ?? 'review',
        doorChips: pulse.doorChips ?? [],
        ...(userLocation ? { lat: userLocation.lat, lng: userLocation.lng } : {}),
      }),
    })
    return response.ok
  } catch {
    return false
  }
}

export async function syncQueuedPulseToApi(payload: {
  id: string
  venueId: string
  energyRating: Pulse['energyRating']
  caption?: string
  photos: string[]
  video?: string
  hashtags?: string[]
  crewId?: string
  kind?: PulseKind
  doorChips?: DoorChip[]
  lat?: number
  lng?: number
}): Promise<boolean> {
  try {
    const headers = await getBearerHeaders()
    const response = await fetch('/api/pulses/create', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        venueId: payload.venueId,
        energyRating: payload.energyRating,
        caption: payload.caption,
        photos: payload.photos,
        video: payload.video ?? null,
        hashtags: payload.hashtags ?? [],
        crewId: payload.crewId ?? null,
        kind: payload.kind ?? (payload.caption?.trim() ? 'review' : 'pulse'),
        doorChips: payload.doorChips ?? [],
        ...(typeof payload.lat === 'number' && typeof payload.lng === 'number'
          ? { lat: payload.lat, lng: payload.lng }
          : {}),
      }),
    })
    return response.ok
  } catch {
    return false
  }
}

export async function fetchEventsFromApi(): Promise<VenueEvent[] | null> {
  try {
    const response = await fetch('/api/events')
    if (!response.ok) return null
    const payload = await parseJsonSafely<ApiListResponse<VenueEvent>>(response)
    return payload?.data ?? null
  } catch {
    return null
  }
}

export async function fetchPulsesFromApi(): Promise<Pulse[] | null> {
  try {
    const response = await fetch('/api/pulses')
    if (!response.ok) return null
    const payload = await parseJsonSafely<ApiListResponse<Pulse>>(response)
    return payload?.data ?? null
  } catch {
    return null
  }
}

export async function postEventToApi(event: VenueEvent): Promise<boolean> {
  try {
    const response = await fetch('/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(event),
    })
    return response.ok
  } catch {
    return false
  }
}
