import { useCallback, useMemo, useState } from 'react'
import { Notification, GroupedNotification, NotificationWithData, Pulse, User, Venue } from '@/lib/types'
import { NotificationCard } from '@/components/NotificationCard'
import { groupNotifications } from '@/lib/notification-grouping'
import { useNotificationSettings } from '@/hooks/use-notification-settings'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { CheckCircle, Bell } from '@phosphor-icons/react'

const EMPTY_NOTIFICATIONS: Notification[] = []

interface NotificationFeedProps {
  currentUser: User
  pulses: Pulse[]
  venues: Venue[]
  onNotificationClick: (notification: GroupedNotification) => void
  notifications?: Notification[]
  onNotificationsChange?: (update: Notification[] | ((current: Notification[] | undefined) => Notification[])) => void
  onMarkNotificationsRead?: (ids: string[]) => void | Promise<void>
  onMarkAllNotificationsRead?: () => void | Promise<void>
}

export function NotificationFeed({
  currentUser,
  pulses,
  venues,
  onNotificationClick,
  notifications: notificationsProp,
  onNotificationsChange,
  onMarkNotificationsRead,
  onMarkAllNotificationsRead,
}: NotificationFeedProps) {
  const notifications = notificationsProp ?? EMPTY_NOTIFICATIONS
  const [filter, setFilter] = useState<'all' | 'unread'>('all')
  const { settings } = useNotificationSettings()

  const pulseById = useMemo(
    () => new Map(pulses.map((pulse) => [pulse.id, pulse])),
    [pulses]
  )
  const venueById = useMemo(
    () => new Map(venues.map((venue) => [venue.id, venue])),
    [venues]
  )

  const enrichedNotifications = useMemo(() => {
    return (notifications || [])
      .map((notification): NotificationWithData | null => {
        const pulse = notification.pulseId
          ? pulseById.get(notification.pulseId)
          : undefined

        const venue = notification.venueId
          ? venueById.get(notification.venueId)
          : pulse
            ? venueById.get(pulse.venueId)
            : undefined

        const user =
          notification.type === 'friend_pulse' || notification.type === 'pulse_reaction'
            ? currentUser
            : undefined

        const recommendedVenue = notification.recommendedVenueId
          ? venueById.get(notification.recommendedVenueId)
          : undefined

        if (!notification.pulseId && !notification.venueId) return null

        return {
          ...notification,
          user,
          pulse: pulse && venue
            ? {
              ...pulse,
              user: currentUser,
              venue
            }
            : undefined,
          venue,
          recommendedVenue
        }
      })
      .filter((n): n is NotificationWithData => n !== null)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  }, [currentUser, notifications, pulseById, venueById])

  const groupedNotifications = useMemo(() => {
    return groupNotifications(enrichedNotifications, {
      groupReactions: settings?.groupReactions ?? true,
      groupFriendPulses: settings?.groupFriendPulses ?? false,
      groupTrendingVenues: settings?.groupTrendingVenues ?? false
    })
  }, [enrichedNotifications, settings?.groupFriendPulses, settings?.groupReactions, settings?.groupTrendingVenues])

  const filteredNotifications = useMemo(
    () => filter === 'unread'
      ? groupedNotifications.filter((n) => !n.read)
      : groupedNotifications,
    [filter, groupedNotifications]
  )

  const unreadCount = useMemo(
    () => groupedNotifications.filter((n) => !n.read).length,
    [groupedNotifications]
  )

  const markAsRead = useCallback((notificationIds: string[]) => {
    if (notificationIds.length === 0) return
    if (onMarkNotificationsRead) {
      void onMarkNotificationsRead(notificationIds)
      return
    }
    if (!onNotificationsChange) return
    const idSet = new Set(notificationIds)
    onNotificationsChange((current) => {
      if (!current) return []
      return current.map((n) => (idSet.has(n.id) ? { ...n, read: true } : n))
    })
  }, [onMarkNotificationsRead, onNotificationsChange])

  const markAllAsRead = useCallback(() => {
    if (onMarkAllNotificationsRead) {
      void onMarkAllNotificationsRead()
      return
    }
    if (!onNotificationsChange) return
    onNotificationsChange((current) => {
      if (!current) return []
      return current.map((n) => ({ ...n, read: true }))
    })
  }, [onMarkAllNotificationsRead, onNotificationsChange])

  const handleNotificationClick = useCallback((notification: GroupedNotification) => {
    const idSet = new Set<string>(
      notification.groupedIds?.length ? notification.groupedIds : [notification.id],
    )

    if (notification.groupedUsers && notification.count && notification.count > 1) {
      for (const n of notifications) {
        if (n.type === 'pulse_reaction' && n.pulseId === notification.pulseId) {
          idSet.add(n.id)
        }
      }
    }

    markAsRead(Array.from(idSet))
    onNotificationClick(notification)
  }, [markAsRead, notifications, onNotificationClick])

  if (groupedNotifications.length === 0) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-6">
        <div className="flex flex-col items-center justify-center py-16 space-y-4">
          <div className="w-20 h-20 rounded-full bg-secondary flex items-center justify-center">
            <Bell size={40} className="text-muted-foreground" />
          </div>
          <div className="text-center space-y-2">
            <h3 className="text-lg font-bold">No notifications yet</h3>
            <p className="text-sm text-muted-foreground max-w-xs">
              When your friends post pulses or react to yours, you'll see them here
            </p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-6 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold">Notifications</h2>
          {unreadCount > 0 && (
            <p className="text-sm text-muted-foreground mt-1">
              {unreadCount} unread notification{unreadCount !== 1 ? 's' : ''}
            </p>
          )}
        </div>
        {unreadCount > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={markAllAsRead}
            className="text-accent hover:text-accent hover:bg-accent/10"
          >
            <CheckCircle size={18} weight="bold" className="mr-2" />
            Mark all read
          </Button>
        )}
      </div>

      <div className="flex items-center gap-2">
        <Button
          variant={filter === 'all' ? 'default' : 'ghost'}
          size="sm"
          onClick={() => setFilter('all')}
          className={filter === 'all' ? 'bg-primary' : ''}
        >
          All
        </Button>
        <Button
          variant={filter === 'unread' ? 'default' : 'ghost'}
          size="sm"
          onClick={() => setFilter('unread')}
          className={filter === 'unread' ? 'bg-primary' : ''}
        >
          Unread {unreadCount > 0 && `(${unreadCount})`}
        </Button>
      </div>

      <Separator />

      <div className="space-y-3">
        {filteredNotifications.length === 0 ? (
          <div className="text-center py-12">
            <p className="text-sm text-muted-foreground">
              No unread notifications
            </p>
          </div>
        ) : (
          filteredNotifications.map((notification) => (
            <NotificationCard
              key={notification.id}
              notification={notification}
              onClick={() => handleNotificationClick(notification)}
            />
          ))
        )}
      </div>
    </div>
  )
}
