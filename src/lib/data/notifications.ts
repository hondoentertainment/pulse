/**
 * Notifications queries for the signed-in user.
 *
 * RLS blocks read of other users' rows, so all reads implicitly scope to
 * the current session. We still pass `auth.uid()` filters explicitly so
 * query plans stay tight.
 */

import { supabase } from '@/lib/supabase'
import { requireUserId } from '@/lib/auth/require-auth'
import { fromAlive, unwrap } from '@/lib/auth/rls-helpers'
import type { Notification, NotificationType } from '@/lib/types'

export interface NotificationRow {
  id: string
  user_id: string
  type: NotificationType
  pulse_id: string | null
  venue_id: string | null
  reaction_type: string | null
  energy_threshold: string | null
  recommended_venue_id: string | null
  read: boolean
  created_at: string
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function notificationsQueryKey(userId: string) {
  return ['notifications', userId] as const
}

/**
 * Returns true when an ID is a Postgres UUID row in `public.notifications`,
 * false for synthetic client-only IDs (e.g. `notif-surge-*`, `owner-reply-*`).
 */
export function isServerNotificationId(id: string): boolean {
  return UUID_REGEX.test(id)
}

export function rowToNotification(row: NotificationRow): Notification {
  return {
    id: row.id,
    userId: row.user_id,
    type: row.type,
    pulseId: row.pulse_id ?? undefined,
    venueId: row.venue_id ?? undefined,
    reactionType: (row.reaction_type as Notification['reactionType']) ?? undefined,
    energyThreshold: (row.energy_threshold as Notification['energyThreshold']) ?? undefined,
    recommendedVenueId: row.recommended_venue_id ?? undefined,
    read: row.read,
    createdAt: row.created_at,
  }
}

function matchesSyntheticNotification(serverRow: Notification, localRow: Notification): boolean {
  if (serverRow.type !== localRow.type) return false
  if (serverRow.type === 'friend_pulse' || serverRow.type === 'pulse_reaction') {
    return Boolean(
      serverRow.pulseId
      && serverRow.pulseId === localRow.pulseId
      && serverRow.reactionType === localRow.reactionType,
    )
  }
  if (serverRow.type === 'impact') {
    return Boolean(
      serverRow.pulseId
      && serverRow.pulseId === localRow.pulseId
      && serverRow.energyThreshold === localRow.energyThreshold,
    )
  }
  if (serverRow.type === 'wave') {
    return Boolean(
      serverRow.venueId
      && serverRow.venueId === localRow.venueId
      && serverRow.recommendedVenueId === localRow.recommendedVenueId,
    )
  }
  if (serverRow.type === 'venue_surge') {
    return Boolean(serverRow.venueId && serverRow.venueId === localRow.venueId)
  }
  return false
}

function sortNotificationsNewestFirst(rows: Notification[]): Notification[] {
  return [...rows].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  )
}

/**
 * Merges authoritative server notifications with any client-synthesized local
 * notifications, deduplicating by ID and semantic match so Realtime inserts
 * supersede synthetic notices rather than creating duplicate entries.
 */
export function mergeServerNotifications(
  current: readonly Notification[],
  serverRows: readonly Notification[],
): Notification[] {
  const byId = new Map<string, Notification>()
  for (const row of serverRows) {
    byId.set(row.id, row)
  }
  const dedupedServer = Array.from(byId.values())

  const keptLocal = current.filter((row) => {
    if (isServerNotificationId(row.id)) return false
    if (byId.has(row.id)) return false
    return !dedupedServer.some((serverRow) => matchesSyntheticNotification(serverRow, row))
  })

  return sortNotificationsNewestFirst([...dedupedServer, ...keptLocal])
}

/**
 * Applies a Realtime INSERT, UPDATE, or DELETE event to a cached list of
 * notifications, deduplicating by ID and semantic match.
 */
export function applyNotificationRealtimeEvent(
  current: readonly Notification[],
  eventType: 'INSERT' | 'UPDATE' | 'DELETE',
  nextRow?: Notification | null,
  deletedId?: string | null,
): Notification[] {
  if (eventType === 'DELETE') {
    if (!deletedId) return [...current]
    return current.filter((row) => row.id !== deletedId)
  }

  if (!nextRow) return [...current]

  if (eventType === 'UPDATE') {
    const exists = current.some((row) => row.id === nextRow.id)
    if (exists) {
      return current.map((row) => (row.id === nextRow.id ? nextRow : row))
    }
    return sortNotificationsNewestFirst([nextRow, ...current])
  }

  // INSERT: deduplicate against existing IDs and matching synthetic notices
  const filtered = current.filter((row) => {
    if (row.id === nextRow.id) return false
    if (!isServerNotificationId(row.id) && matchesSyntheticNotification(nextRow, row)) {
      return false
    }
    return true
  })

  return sortNotificationsNewestFirst([nextRow, ...filtered])
}

const SELECT_COLUMNS = `
  id, user_id, type, pulse_id, venue_id, reaction_type,
  energy_threshold, recommended_venue_id, read, created_at
`.trim()

export async function listMyNotifications(limit = 100): Promise<Notification[]> {
  const userId = await requireUserId()
  const result = await fromAlive('notifications', SELECT_COLUMNS, { includeDeleted: true })
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit)
  const rows = unwrap<NotificationRow[]>(result)
  return rows.map(rowToNotification)
}

export async function countUnreadNotifications(): Promise<number> {
  const userId = await requireUserId()
  const { count, error } = await supabase
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('read', false)
  if (error) throw error
  return count ?? 0
}

export async function markNotificationRead(id: string): Promise<void> {
  const userId = await requireUserId()
  const result = await supabase
    .from('notifications')
    .update({ read: true })
    .eq('id', id)
    .eq('user_id', userId)
  if (result.error) throw result.error
}

export async function markAllNotificationsRead(): Promise<void> {
  const userId = await requireUserId()
  const result = await supabase
    .from('notifications')
    .update({ read: true })
    .eq('user_id', userId)
    .eq('read', false)
  if (result.error) throw result.error
}
