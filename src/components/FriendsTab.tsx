import { Link } from 'react-router-dom'
import { MySpotsFeed } from '@/components/MySpotsFeed'
import { NotificationFeed } from '@/components/NotificationFeed'
import { FriendSuggestions } from '@/components/FriendSuggestions'
import { FollowUserButton } from '@/components/FollowUserButton'
import { getPeopleYouMayKnow } from '@/lib/social-graph'
import { placeholderPulseAuthor } from '@/hooks/use-app-state'
import type { ContentReport } from '@/lib/content-moderation'
import type { GroupedNotification, Notification, Pulse, PulseWithUser, User, Venue } from '@/lib/types'

interface FriendsTabProps {
  currentUser: User
  followedVenues: Venue[]
  pulses: Pulse[]
  pulsesWithUsers: PulseWithUser[]
  venues: Venue[]
  userLocation: { lat: number; lng: number } | null
  unitSystem: 'imperial' | 'metric'
  notifications?: Notification[]
  onNotificationsChange?: (update: Notification[] | ((current: Notification[] | undefined) => Notification[])) => void
  onMarkNotificationsRead?: (ids: string[]) => void | Promise<void>
  onMarkAllNotificationsRead?: () => void | Promise<void>
  onNotificationClick: (notification: GroupedNotification) => void
  onVenueClick: (venue: Venue) => void
  onToggleFollow: (venueId: string) => void
  onReaction: (pulseId: string, type: 'fire' | 'eyes' | 'skull' | 'lightning') => void
  onAddFriend?: (userId: string) => void
  onToggleFriend?: (userId: string) => void
  onReport?: (report: ContentReport) => void
}

export function FriendsTab({
  currentUser,
  followedVenues,
  pulses,
  pulsesWithUsers,
  venues,
  userLocation,
  unitSystem,
  notifications,
  onNotificationsChange,
  onMarkNotificationsRead,
  onMarkAllNotificationsRead,
  onNotificationClick,
  onVenueClick,
  onToggleFollow,
  onReaction,
  onAddFriend,
  onToggleFriend,
  onReport,
}: FriendsTabProps) {
  const authors = Array.from(
    new Map(pulsesWithUsers.map((pulse) => [pulse.user.id, pulse.user])).values(),
  )
  const suggestions = getPeopleYouMayKnow(currentUser, authors, pulses).slice(0, 5)
  const followedPeople = (currentUser.friends ?? []).map((id) => (
    authors.find((user) => user.id === id) ?? placeholderPulseAuthor(id)
  ))
  const followableAuthors = authors
    .filter((user) => user.id !== currentUser.id && !(currentUser.friends ?? []).includes(user.id))
    .slice(0, 8)

  return (
    <div className="pb-16">
      <div className="mx-auto flex max-w-2xl items-center justify-between px-4 pt-4">
        <div>
          <h2 className="text-xl font-bold">Friends</h2>
          <p className="text-sm text-muted-foreground">Followed venues and real activity from people you know.</p>
        </div>
        <div className="flex flex-col items-end gap-1 text-sm">
          <Link to="/crews">My groups →</Link>
          <Link to="/events">Tonight’s events →</Link>
        </div>
      </div>
      <div className="mx-auto max-w-2xl space-y-4 px-4 pt-4">
        {followedPeople.length > 0 && (
          <section className="space-y-2 rounded-2xl border border-border bg-card p-4">
            <h3 className="text-sm font-bold">Following</h3>
            {followedPeople.map((person) => (
              <div key={person.id} className="flex items-center justify-between gap-3">
                <p className="truncate text-sm font-medium">{person.username}</p>
                {onToggleFriend && (
                  <FollowUserButton
                    following
                    onClick={() => onToggleFriend(person.id)}
                  />
                )}
              </div>
            ))}
          </section>
        )}
        {suggestions.length > 0 && onAddFriend ? (
          <FriendSuggestions suggestions={suggestions} onAddFriend={onAddFriend} />
        ) : followableAuthors.length > 0 && onAddFriend ? (
          <section className="space-y-2 rounded-2xl border border-border bg-card p-4">
            <h3 className="text-sm font-bold">People pulsing tonight</h3>
            {followableAuthors.map((person) => (
              <div key={person.id} className="flex items-center justify-between gap-3">
                <p className="truncate text-sm font-medium">{person.username}</p>
                <FollowUserButton
                  following={false}
                  onClick={() => onAddFriend(person.id)}
                />
              </div>
            ))}
          </section>
        ) : (
          <div className="space-y-3 rounded-2xl border border-border bg-card p-4">
            <p className="text-sm text-muted-foreground">
              People show up here after they pulse at the same rooms as you. Invite someone from a venue page.
            </p>
            <Link to="/" className="inline-flex text-sm font-medium text-primary">
              Open a room and invite →
            </Link>
          </div>
        )}
      </div>
      <MySpotsFeed
        followedVenues={followedVenues}
        pulses={pulsesWithUsers}
        userLocation={userLocation}
        unitSystem={unitSystem}
        currentUserId={currentUser.id}
        onVenueClick={onVenueClick}
        onToggleFollow={onToggleFollow}
        onReaction={onReaction}
        onReport={onReport}
      />
      <NotificationFeed
        currentUser={currentUser}
        pulses={pulses}
        venues={venues}
        notifications={notifications}
        onNotificationsChange={onNotificationsChange}
        onMarkNotificationsRead={onMarkNotificationsRead}
        onMarkAllNotificationsRead={onMarkAllNotificationsRead}
        onNotificationClick={onNotificationClick}
      />
    </div>
  )
}
