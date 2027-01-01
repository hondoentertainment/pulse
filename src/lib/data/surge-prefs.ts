/**
 * Persist surge mute + quiet hours on existing follows / push_tokens rows.
 * A missing column or signed-out user is an honest failure — delivery
 * still no-ops when VAPID keys are absent.
 */

import { supabase } from '@/lib/supabase'
import { requireUserId } from '@/lib/auth/require-auth'
import { hourOrNull, type QuietHours } from '@/lib/surge-prefs'
import { detectBrowserTimeZone, isValidIanaTimeZone, resolvePushTimeZone } from '@/lib/venue-surge-notify'

export interface ServerQuietHours extends QuietHours {
  timezone: string | null
}

export async function fetchVenueSurgeMutedFromServer(venueId: string): Promise<boolean | null> {
  try {
    const userId = await requireUserId({ action: 'read venue surge mute status' })
    const { data, error } = await supabase
      .from('follows')
      .select('surge_muted')
      .eq('follower_id', userId)
      .eq('target_kind', 'venue')
      .eq('target_venue_id', venueId)
      .is('deleted_at', null)
      .maybeSingle()
    if (error || !data || typeof data.surge_muted !== 'boolean') return null
    return data.surge_muted
  } catch {
    return null
  }
}

export async function fetchQuietHoursFromServer(): Promise<ServerQuietHours | null> {
  try {
    const userId = await requireUserId({ action: 'read surge quiet hours' })
    let { data, error } = await supabase
      .from('push_tokens')
      .select('quiet_hours_start, quiet_hours_end, timezone')
      .eq('user_id', userId)
      .eq('platform', 'web')
      .order('last_seen_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error && /timezone/i.test(error.message ?? '')) {
      const fallback = await supabase
        .from('push_tokens')
        .select('quiet_hours_start, quiet_hours_end')
        .eq('user_id', userId)
        .eq('platform', 'web')
        .order('last_seen_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      data = fallback.data
        ? { ...fallback.data, timezone: null }
        : null
      error = fallback.error
    }
    if (error || !data) return null
    return {
      start: hourOrNull(data.quiet_hours_start),
      end: hourOrNull(data.quiet_hours_end),
      timezone: isValidIanaTimeZone(data.timezone) ? data.timezone.trim() : null,
    }
  } catch {
    return null
  }
}

export async function saveVenueSurgeMuted(venueId: string, muted: boolean): Promise<boolean> {
  try {
    const userId = await requireUserId({ action: 'mute venue surge alerts' })
    const { error } = await supabase
      .from('follows')
      .update({ surge_muted: muted })
      .eq('follower_id', userId)
      .eq('target_kind', 'venue')
      .eq('target_venue_id', venueId)
      .is('deleted_at', null)
    return !error
  } catch {
    return false
  }
}

export async function saveQuietHoursOnServer(
  hours: QuietHours,
  timezone?: string | null,
): Promise<boolean> {
  try {
    const userId = await requireUserId({ action: 'save surge quiet hours' })
    const tz = resolvePushTimeZone(timezone ?? detectBrowserTimeZone())
    const base = {
      quiet_hours_start: hours.start,
      quiet_hours_end: hours.end,
    }
    let { data, error } = await supabase
      .from('push_tokens')
      .update({ ...base, timezone: tz })
      .eq('user_id', userId)
      .eq('platform', 'web')
      .select('id')
    if (error && /timezone/i.test(error.message ?? '')) {
      const retry = await supabase
        .from('push_tokens')
        .update(base)
        .eq('user_id', userId)
        .eq('platform', 'web')
        .select('id')
      data = retry.data
      error = retry.error
    }
    if (error) return false
    return Array.isArray(data) && data.length > 0
  } catch {
    return false
  }
}
