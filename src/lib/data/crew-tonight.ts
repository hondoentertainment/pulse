import { supabase } from '@/lib/supabase'
import { requireUserId } from '@/lib/auth/require-auth'
import {
  canSaveCrewTonight,
  getCurrentNightDate,
  sanitizeCrewMemberIds,
  type CrewTonightPick,
} from '@/lib/crew-tonight'
import {
  crewImHereForViewer,
  viewerInCrew,
  type CrewPresenceRow,
  type CrewTonightMembership,
} from '@/lib/crew-im-here'
import { isHeadingActive } from '@/lib/heading-there'
import { isPresenceActive } from '@/lib/here-now'

export interface FollowedProfileSummary {
  id: string
  username: string
}

export interface CrewTonightMemberSummary {
  id: string
  username: string
  isOwner: boolean
  status: 'here' | 'heading' | 'crew'
  checkedInAt?: string
  headingSince?: string
}

export interface CrewTonightHeadingSummary {
  userId: string
  displayName: string
  createdAt: string
}

export interface CrewTonightSummary {
  id: string
  ownerId: string
  venueId: string
  nightDate: string
  createdAt: string
  members: CrewTonightMemberSummary[]
  activeHeadings: CrewTonightHeadingSummary[]
  hereNow: CrewPresenceRow[]
}

function extractEmbeddedUsername(profiles: unknown): string | null {
  if (!profiles) return null
  if (Array.isArray(profiles)) {
    const first = profiles[0] as { username?: unknown } | undefined
    return typeof first?.username === 'string' && first.username.trim()
      ? first.username.trim()
      : null
  }
  if (typeof profiles === 'object') {
    const username = (profiles as { username?: unknown }).username
    return typeof username === 'string' && username.trim() ? username.trim() : null
  }
  return null
}

/** Resolve real profile usernames for a list of user IDs. */
export async function listFollowedProfiles(
  userIds: readonly string[],
): Promise<FollowedProfileSummary[]> {
  const uniqueIds = [...new Set(userIds.filter(Boolean))]
  if (uniqueIds.length === 0) return []
  const { data, error } = await supabase
    .from('profiles')
    .select('id, username')
    .in('id', uniqueIds)
  const nameById = new Map<string, string>()
  if (!error && Array.isArray(data)) {
    for (const row of data) {
      const id = typeof row.id === 'string' ? row.id : ''
      const username = typeof row.username === 'string' ? row.username.trim() : ''
      if (id && username) nameById.set(id, username)
    }
  }
  return uniqueIds.map((id) => ({
    id,
    username: nameById.get(id) ?? id.slice(0, 8),
  }))
}

export async function saveCrewTonight(input: {
  venueId: string
  memberUserIds: string[]
  followedUserIds: string[]
}): Promise<CrewTonightPick> {
  const userId = await requireUserId({ action: 'pick a crew' })
  const members = sanitizeCrewMemberIds(input.followedUserIds, input.memberUserIds, userId)
  if (!canSaveCrewTonight(members)) {
    throw new Error('Pick 2–4 people you already follow')
  }
  const { error } = await supabase.from('crew_tonight').upsert({
    owner_id: userId,
    venue_id: input.venueId,
    member_user_ids: members,
    night_date: getCurrentNightDate(),
  }, { onConflict: 'owner_id,venue_id,night_date' })
  if (error) throw Object.assign(new Error(error.message), { cause: error })
  return { ownerId: userId, venueId: input.venueId, memberUserIds: members }
}

/** Crew mates here at the pinned venue for tonight. Guests and other crews get nothing. */
export async function listCrewImHere(
  venueId: string,
  now: Date = new Date(),
): Promise<CrewPresenceRow[]> {
  let viewerId: string
  try {
    viewerId = await requireUserId({ action: 'see your crew' })
  } catch {
    return []
  }
  const nightDate = getCurrentNightDate(now)
  const { data: crews, error } = await supabase
    .from('crew_tonight')
    .select('owner_id, venue_id, member_user_ids')
    .eq('venue_id', venueId)
    .eq('night_date', nightDate)
  if (error || !crews) return []
  const memberships: CrewTonightMembership[] = crews.map((row) => ({
    ownerId: String(row.owner_id),
    venueId: String(row.venue_id),
    memberUserIds: Array.isArray(row.member_user_ids) ? row.member_user_ids.map(String) : [],
  }))
  const mateIds = new Set<string>()
  for (const crew of memberships) {
    if (viewerInCrew(crew, viewerId)) {
      mateIds.add(crew.ownerId)
      crew.memberUserIds.forEach((id) => mateIds.add(id))
    }
  }
  mateIds.delete(viewerId)
  if (mateIds.size === 0) return []
  const { data: presence } = await supabase
    .from('presence')
    .select('user_id, venue_id, checked_in_at, left_at, profiles(username)')
    .eq('venue_id', venueId)
    .in('user_id', [...mateIds])
    .is('left_at', null)
  const rows: CrewPresenceRow[] = (presence ?? []).map((row) => ({
    userId: String(row.user_id),
    venueId: String(row.venue_id),
    checkedInAt: String(row.checked_in_at),
    leftAt: row.left_at ? String(row.left_at) : null,
    username: extractEmbeddedUsername((row as { profiles?: unknown }).profiles),
  }))
  return crewImHereForViewer({
    viewerId,
    crews: memberships,
    presence: rows,
    venueId,
    nowMs: now.getTime(),
  })
}

/**
 * Signed-in viewer's active tonight crews with resolved usernames,
 * active venue headings, and crew members currently on site.
 */
export async function listMyCrewsTonight(
  now: Date = new Date(),
): Promise<CrewTonightSummary[]> {
  let viewerId: string
  try {
    viewerId = await requireUserId({ action: 'see your crews tonight' })
  } catch {
    return []
  }

  const nightDate = getCurrentNightDate(now)
  const nowMs = now.getTime()

  const { data: crewRows, error } = await supabase
    .from('crew_tonight')
    .select('id, owner_id, venue_id, member_user_ids, night_date, created_at')
    .eq('night_date', nightDate)
    .order('created_at', { ascending: false })

  if (error || !crewRows || crewRows.length === 0) return []

  const visibleCrews = crewRows
    .map((row) => ({
      id: String(row.id ?? `${row.owner_id}-${row.venue_id}-${row.night_date}`),
      ownerId: String(row.owner_id),
      venueId: String(row.venue_id),
      memberUserIds: Array.isArray(row.member_user_ids) ? row.member_user_ids.map(String) : [],
      nightDate: String(row.night_date ?? nightDate),
      createdAt: String(row.created_at ?? now.toISOString()),
    }))
    .filter((crew) => viewerInCrew(crew, viewerId))

  if (visibleCrews.length === 0) return []

  const allUserIds = new Set<string>()
  const allVenueIds = new Set<string>()
  for (const crew of visibleCrews) {
    allVenueIds.add(crew.venueId)
    allUserIds.add(crew.ownerId)
    crew.memberUserIds.forEach((id) => allUserIds.add(id))
  }

  const userIdList = [...allUserIds]
  const venueIdList = [...allVenueIds]

  const [profiles, presenceRes, headingsRes] = await Promise.all([
    listFollowedProfiles(userIdList),
    supabase
      .from('presence')
      .select('user_id, venue_id, checked_in_at, left_at')
      .in('venue_id', venueIdList)
      .in('user_id', userIdList)
      .is('left_at', null),
    supabase
      .from('venue_headings')
      .select('user_id, venue_id, display_name, created_at, cancelled_at')
      .in('venue_id', venueIdList)
      .in('user_id', userIdList)
      .is('cancelled_at', null)
      .order('created_at', { ascending: false }),
  ])

  const nameById = new Map(profiles.map((p) => [p.id, p.username]))

  const activePresenceByVenueUser = new Map<string, CrewPresenceRow>()
  for (const row of presenceRes.data ?? []) {
    const userId = String(row.user_id)
    const venueId = String(row.venue_id)
    const checkedInAt = String(row.checked_in_at)
    const leftAt = row.left_at ? String(row.left_at) : null
    if (!isPresenceActive(checkedInAt, leftAt, nowMs)) continue
    const key = `${venueId}:${userId}`
    if (!activePresenceByVenueUser.has(key)) {
      activePresenceByVenueUser.set(key, {
        userId,
        venueId,
        checkedInAt,
        leftAt,
        username: nameById.get(userId) ?? null,
      })
    }
  }

  const activeHeadingByVenueUser = new Map<string, CrewTonightHeadingSummary>()
  for (const row of headingsRes.data ?? []) {
    const userId = String(row.user_id)
    const venueId = String(row.venue_id)
    const createdAt = String(row.created_at)
    const cancelledAt = row.cancelled_at ? String(row.cancelled_at) : null
    const displayName =
      nameById.get(userId) ??
      (typeof row.display_name === 'string' && row.display_name.trim()
        ? row.display_name.trim()
        : userId.slice(0, 8))
    if (!isHeadingActive({ createdAt, cancelledAt }, nowMs)) continue
    const key = `${venueId}:${userId}`
    if (!activeHeadingByVenueUser.has(key)) {
      activeHeadingByVenueUser.set(key, { userId, displayName, createdAt })
    }
  }

  return visibleCrews.map((crew) => {
    const participantIds = [...new Set([crew.ownerId, ...crew.memberUserIds])]
    const members: CrewTonightMemberSummary[] = participantIds.map((id) => {
      const key = `${crew.venueId}:${id}`
      const presenceRow = activePresenceByVenueUser.get(key)
      const headingRow = activeHeadingByVenueUser.get(key)
      const status: CrewTonightMemberSummary['status'] = presenceRow
        ? 'here'
        : headingRow
          ? 'heading'
          : 'crew'
      return {
        id,
        username: nameById.get(id) ?? headingRow?.displayName ?? id.slice(0, 8),
        isOwner: id === crew.ownerId,
        status,
        checkedInAt: presenceRow?.checkedInAt,
        headingSince: headingRow?.createdAt,
      }
    })

    const activeHeadings: CrewTonightHeadingSummary[] = participantIds
      .map((id) => activeHeadingByVenueUser.get(`${crew.venueId}:${id}`))
      .filter((row): row is CrewTonightHeadingSummary => Boolean(row))

    const hereNow: CrewPresenceRow[] = participantIds
      .filter((id) => id !== viewerId)
      .map((id) => activePresenceByVenueUser.get(`${crew.venueId}:${id}`))
      .filter((row): row is CrewPresenceRow => Boolean(row))

    return {
      id: crew.id,
      ownerId: crew.ownerId,
      venueId: crew.venueId,
      nightDate: crew.nightDate,
      createdAt: crew.createdAt,
      members,
      activeHeadings,
      hereNow,
    }
  })
}
