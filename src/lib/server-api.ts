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

async function getAuthHeader(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    return token ? { Authorization: `Bearer ${token}` } : {}
  } catch {
    return {}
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

export async function postEventToApi(event: VenueEvent): Promise<boolean> {
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(await getAuthHeader()),
    }
    const response = await fetch('/api/events', {
      method: 'POST',
      headers,
      body: JSON.stringify(event),
    })
    return response.ok
  } catch {
    return false
  }
}
