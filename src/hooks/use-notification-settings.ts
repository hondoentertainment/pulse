import { useCallback } from 'react'
import { useKV } from '@github/spark/hooks'

export interface NotificationSettings {
  friendPulses: boolean
  friendNearbyVenues: boolean
  trendingVenues: boolean
  pulseReactions: boolean
  weeklyDigest: boolean
  groupReactions: boolean
  groupFriendPulses: boolean
  groupTrendingVenues: boolean
}

const DEFAULT_SETTINGS: NotificationSettings = {
  friendPulses: true,
  friendNearbyVenues: true,
  trendingVenues: true,
  pulseReactions: true,
  weeklyDigest: false,
  groupReactions: true,
  groupFriendPulses: false,
  groupTrendingVenues: false
}

export function useNotificationSettings() {
  const [settings, setSettings] = useKV<NotificationSettings>(
    'notification-settings',
    DEFAULT_SETTINGS
  )

  const updateSetting = useCallback((key: keyof NotificationSettings, value: boolean) => {
    setSettings((current) => {
      if (!current) return DEFAULT_SETTINGS
      return {
        ...current,
        [key]: value
      }
    })
  }, [setSettings])

  const applyOnboardingNotificationPreference = useCallback((enabled: boolean) => {
    setSettings((current) => {
      const base = current ?? DEFAULT_SETTINGS
      if (enabled) {
        return {
          ...base,
          friendPulses: true,
          friendNearbyVenues: true,
          trendingVenues: true,
          pulseReactions: true,
        }
      }
      return {
        ...base,
        friendPulses: false,
        friendNearbyVenues: false,
        trendingVenues: false,
        pulseReactions: false,
        weeklyDigest: false,
        groupReactions: false,
        groupFriendPulses: false,
        groupTrendingVenues: false,
      }
    })
  }, [setSettings])

  return {
    settings,
    updateSetting,
    applyOnboardingNotificationPreference,
  }
}
