import { User } from '@/lib/types'
import { Card } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { useUnitPreference } from '@/hooks/use-unit-preference'
import { useNotificationSettings } from '@/hooks/use-notification-settings'
import {
  ArrowLeft, Bell, Eye, EyeSlash, Ruler, Shield, Palette,
  Export, Trash, UsersFour, TrendUp, Sparkle, EnvelopeSimple, Info, WifiSlash,
  Translate, DownloadSimple, Eyeglasses, MapPin, Flag,
} from '@phosphor-icons/react'
import { US_CITY_LOCATIONS } from '@/lib/us-venues'
import { toast } from 'sonner'
import { getPendingCount, clearQueue, getLastQueueSyncStatus, getQueueRetryInfo } from '@/lib/offline-queue'
import { getAvailableLocales, getLocale, setLocale, type Locale } from '@/lib/i18n'
import { getHighContrastMode, setHighContrastMode, type HighContrastMode, prefersReducedMotion } from '@/lib/accessibility'
import { getInstallState, showInstallPrompt, listenForInstallPrompt } from '@/lib/pwa'
import { isFeatureEnabled } from '@/lib/feature-flags'
import { useState, useEffect, useRef } from 'react'
import { listMyPulseReports, type PulseReportRow } from '@/lib/data/pulses'
import { USE_SUPABASE_BACKEND } from '@/lib/data'
import { META_GLASSES_COMPANION_COPY } from '@/lib/meta-glasses-companion'
import { describeVenueSurgePushStub } from '@/lib/venue-surge-watch'
import { readQuietHours, writeQuietHours, type QuietHours } from '@/lib/surge-prefs'
import { fetchQuietHoursFromServer, saveQuietHoursOnServer } from '@/lib/data/surge-prefs'
import { detectBrowserTimeZone } from '@/lib/venue-surge-notify'
import {
  WEB_PUSH_COPY,
  getWebPushStatus,
  readViteVapidPublicKey,
  subscribeWebPush,
  unsubscribeWebPush,
  type WebPushStatus,
} from '@/lib/web-push-client'
import {
  persistWebPushSubscription,
  removeWebPushSubscription,
} from '@/lib/data/web-push-subscriptions'
import { motion } from 'framer-motion'

interface SettingsPageProps {
  currentUser: User
  onBack: () => void
  onUpdateUser: (user: User) => void | Promise<void>
  onCityChange?: (location: { lat: number; lng: number }) => void
  onOpenSafetyContacts?: () => void
}

export function SettingsPage({ currentUser, onBack, onUpdateUser, onCityChange, onOpenSafetyContacts }: SettingsPageProps) {
  const { setUnitSystem, isImperial } = useUnitPreference()
  const { settings, updateSetting } = useNotificationSettings()
  const [offlineCount, setOfflineCount] = useState(getPendingCount())
  const [queueSyncStatus, setQueueSyncStatus] = useState(getLastQueueSyncStatus())
  const [queueRetryInfo, setQueueRetryInfo] = useState(getQueueRetryInfo())
  const [currentLocale, setCurrentLocale] = useState<Locale>(getLocale())
  const [contrastMode, setContrastMode] = useState<HighContrastMode>(getHighContrastMode())
  const [canInstallPwa, setCanInstallPwa] = useState(false)
  const [myReports, setMyReports] = useState<PulseReportRow[]>([])
  const installState = getInstallState()
  const surgeStub = describeVenueSurgePushStub()

  useEffect(() => {
    return listenForInstallPrompt(() => setCanInstallPwa(true))
  }, [])

  useEffect(() => {
    if (!USE_SUPABASE_BACKEND) return
    let cancelled = false
    void listMyPulseReports()
      .then((rows) => {
        if (!cancelled) setMyReports(rows)
      })
      .catch(() => {
        if (!cancelled) setMyReports([])
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const intervalId = setInterval(() => {
      setOfflineCount(getPendingCount())
      setQueueSyncStatus(getLastQueueSyncStatus())
      setQueueRetryInfo(getQueueRetryInfo())
    }, 2000)
    return () => clearInterval(intervalId)
  }, [])

  const presenceSettings = currentUser.presenceSettings ?? {
    enabled: true,
    visibility: 'everyone' as const,
    hideAtSensitiveVenues: true,
  }

  const handlePresenceToggle = (enabled: boolean) => {
    onUpdateUser({
      ...currentUser,
      presenceSettings: { ...presenceSettings, enabled },
    })
  }

  const handleVisibilityChange = (visibility: 'everyone' | 'friends' | 'off') => {
    onUpdateUser({
      ...currentUser,
      presenceSettings: { ...presenceSettings, visibility },
    })
  }

  const handleSensitiveVenueToggle = (hide: boolean) => {
    onUpdateUser({
      ...currentUser,
      presenceSettings: { ...presenceSettings, hideAtSensitiveVenues: hide },
    })
  }

  const handleExportData = () => {
    const data = {
      user: currentUser,
      exportedAt: new Date().toISOString(),
    }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `pulse-data-${currentUser.username}.json`
    a.click()
    URL.revokeObjectURL(url)
    toast.success('Data exported!')
  }

  const handleClearOfflineQueue = () => {
    clearQueue()
    setOfflineCount(0)
    setQueueRetryInfo(getQueueRetryInfo())
    toast.success('Offline queue cleared')
  }

  return (
    <div className="min-h-screen bg-background pb-24">
      <div className="sticky top-0 z-10 bg-background/95 backdrop-blur-md border-b border-border">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-3">
          <button onClick={onBack} className="p-2 -ml-2 rounded-full hover:bg-secondary">
            <ArrowLeft size={20} />
          </button>
          <h1 className="text-lg font-bold flex-1">Settings</h1>
          <Badge variant="outline" className="text-xs">v1.0.0</Badge>
        </div>
      </div>

      <div className="max-w-2xl mx-auto px-4 py-4 space-y-4">
        {/* Notifications */}
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0 }}>
          <Card className="p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Bell size={18} weight="fill" className="text-accent" />
              <Label className="font-bold">Notifications</Label>
            </div>

            <SettingRow
              icon={<UsersFour size={16} weight="fill" className="text-primary" />}
              label="Friend Pulses"
              description="When friends post new pulses"
            >
              <Switch
                checked={settings?.friendPulses ?? true}
                onCheckedChange={(checked) => updateSetting('friendPulses', checked)}
                className="data-[state=checked]:bg-primary"
              />
            </SettingRow>

            <SettingRow
              icon={<UsersFour size={16} weight="fill" className="text-accent" />}
              label="Friends Nearby"
              description="When friends are at nearby venues"
            >
              <Switch
                checked={settings?.friendNearbyVenues ?? true}
                onCheckedChange={(checked) => updateSetting('friendNearbyVenues', checked)}
                className="data-[state=checked]:bg-primary"
              />
            </SettingRow>

            <SettingRow
              icon={<TrendUp size={16} weight="fill" className="text-primary" />}
              label="Trending Venues"
              description="Venues surging near you"
            >
              <Switch
                checked={settings?.trendingVenues ?? true}
                onCheckedChange={(checked) => updateSetting('trendingVenues', checked)}
                className="data-[state=checked]:bg-primary"
              />
            </SettingRow>

            <SettingRow
              icon={<Sparkle size={16} weight="fill" className="text-accent" />}
              label="Pulse Reactions"
              description="When someone reacts to your pulses"
            >
              <Switch
                checked={settings?.pulseReactions ?? true}
                onCheckedChange={(checked) => updateSetting('pulseReactions', checked)}
                className="data-[state=checked]:bg-primary"
              />
            </SettingRow>

            <SettingRow
              icon={<EnvelopeSimple size={16} weight="fill" className="text-muted-foreground" />}
              label="Weekly Digest"
              description="Summary of top spots each week"
            >
              <Switch
                checked={settings?.weeklyDigest ?? false}
                onCheckedChange={(checked) => updateSetting('weeklyDigest', checked)}
                className="data-[state=checked]:bg-primary"
              />
            </SettingRow>

            <Separator />

            <WebPushLifecycleRow />

            <SurgeQuietHoursFields />

            <p className="text-[11px] text-muted-foreground">
              Followed-venue Electric alerts use Web Push when Vercel already has VAPID keys.
              Missing keys stay a no-op. Mute a venue from its page. Signal Web Push is not restored.
              Local watch list: {surgeStub.storageKey}.
            </p>

            <div className="rounded-lg bg-secondary/50 p-3">
              <p className="text-sm font-medium">{META_GLASSES_COMPANION_COPY.title}</p>
              <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
                {META_GLASSES_COMPANION_COPY.body}
              </p>
            </div>
          </Card>
        </motion.div>

        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.03 }}>
          <Card className="p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Flag size={18} weight="fill" className="text-destructive" />
              <Label className="font-bold">My reports</Label>
            </div>
            {!USE_SUPABASE_BACKEND ? (
              <p className="text-xs text-muted-foreground">
                Sign in with Supabase to list reports you filed. They persist in pulse_reports.
              </p>
            ) : myReports.length === 0 ? (
              <p className="text-xs text-muted-foreground">You have not reported any live reviews yet.</p>
            ) : (
              <ul className="space-y-2">
                {myReports.map((report) => (
                  <li key={report.id} className="rounded-lg bg-secondary/50 p-3 text-xs">
                    <p className="font-medium text-foreground">{report.reason} · {report.status ?? 'pending'}</p>
                    <p className="text-muted-foreground mt-1">Review {report.pulse_id}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </motion.div>

        {/* Privacy & Presence */}
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }}>
          <Card className="p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Shield size={18} weight="fill" className="text-primary" />
              <Label className="font-bold">Privacy & Presence</Label>
            </div>

            <SettingRow
              icon={presenceSettings.enabled ? <Eye size={16} weight="fill" className="text-green-500" /> : <EyeSlash size={16} weight="fill" className="text-muted-foreground" />}
              label="Show Presence"
              description="Let others see you're at a venue"
            >
              <Switch
                checked={presenceSettings.enabled}
                onCheckedChange={handlePresenceToggle}
                className="data-[state=checked]:bg-primary"
              />
            </SettingRow>

            {presenceSettings.enabled && (
              <>
                <div className="pl-2 space-y-2">
                  <p className="text-xs font-medium text-muted-foreground">Who can see you</p>
                  <div className="flex gap-2">
                    {(['everyone', 'friends', 'off'] as const).map(v => (
                      <button
                        key={v}
                        onClick={() => handleVisibilityChange(v)}
                        className={`px-3 py-1.5 rounded-full text-xs font-medium transition-all ${
                          presenceSettings.visibility === v
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-secondary text-muted-foreground'
                        }`}
                      >
                        {v.charAt(0).toUpperCase() + v.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>

                <SettingRow
                  icon={<Shield size={16} weight="fill" className="text-yellow-500" />}
                  label="Hide at Sensitive Venues"
                  description="Auto-hide presence at certain venue types"
                >
                  <Switch
                    checked={presenceSettings.hideAtSensitiveVenues}
                    onCheckedChange={handleSensitiveVenueToggle}
                    className="data-[state=checked]:bg-primary"
                  />
                </SettingRow>
              </>
            )}

            <div className="flex items-start gap-2 p-3 bg-accent/10 rounded-lg">
              <Info size={14} weight="fill" className="text-accent mt-0.5 flex-shrink-0" />
              <p className="text-xs text-muted-foreground">
                Your exact location is never shared. Only general presence at venues is shown.
              </p>
            </div>

            {isFeatureEnabled('safetyKit') && onOpenSafetyContacts && (
              <button
                type="button"
                onClick={onOpenSafetyContacts}
                className="w-full flex items-center justify-between p-3 bg-secondary/50 hover:bg-secondary rounded-lg transition-colors"
                data-testid="settings-safety-contacts-link"
              >
                <div className="flex items-center gap-3">
                  <Shield size={16} weight="fill" className="text-primary" />
                  <div className="text-left">
                    <p className="text-sm font-medium">Emergency contacts</p>
                    <p className="text-xs text-muted-foreground">Manage who gets alerted in Safety Kit</p>
                  </div>
                </div>
                <span className="text-xs text-muted-foreground">Open</span>
              </button>
            )}
          </Card>
        </motion.div>

        {/* Display */}
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
          <Card className="p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Palette size={18} weight="fill" className="text-primary" />
              <Label className="font-bold">Display</Label>
            </div>

            <div className="flex items-center justify-between p-3 bg-secondary/50 rounded-lg">
              <div className="flex items-center gap-3">
                <Ruler size={16} weight="fill" className="text-primary" />
                <div>
                  <p className="text-sm font-medium">Distance Units</p>
                  <p className="text-xs text-muted-foreground">
                    {isImperial ? 'Miles & feet' : 'Kilometers & meters'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className={`text-xs ${isImperial ? 'text-foreground font-medium' : 'text-muted-foreground'}`}>mi</span>
                <Switch
                  checked={!isImperial}
                  onCheckedChange={(checked) => setUnitSystem(checked ? 'metric' : 'imperial')}
                  className="data-[state=checked]:bg-primary"
                />
                <span className={`text-xs ${!isImperial ? 'text-foreground font-medium' : 'text-muted-foreground'}`}>km</span>
              </div>
            </div>
          </Card>
        </motion.div>

        {/* City */}
        {onCityChange && (
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.11 }}>
            <Card className="p-4 space-y-3">
              <div className="flex items-center gap-2">
                <MapPin size={18} weight="fill" className="text-accent" />
                <Label className="font-bold">City</Label>
              </div>
              <p className="text-xs text-muted-foreground">Simulate being in a different city to explore venues nationwide.</p>
              <div className="flex flex-wrap gap-2">
                {(['nyc', 'la', 'miami', 'chicago', 'austin', 'nashville', 'sf', 'vegas'] as const).map(key => {
                  const city = US_CITY_LOCATIONS[key]
                  if (!city) return null
                  const label = city.name.split(',')[0]
                  return (
                    <button
                      key={key}
                      onClick={() => onCityChange({ lat: city.lat, lng: city.lng })}
                      className="px-3 py-1.5 rounded-full text-xs font-medium bg-secondary text-muted-foreground hover:bg-primary hover:text-primary-foreground transition-all"
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
            </Card>
          </motion.div>
        )}

        {/* Language */}
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.12 }}>
          <Card className="p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Translate size={18} weight="fill" className="text-primary" />
              <Label className="font-bold">Language</Label>
              <Badge variant="outline" className="text-xs">
                {getAvailableLocales().find(l => l.code === currentLocale)?.name || 'English'}
              </Badge>
            </div>
            <div className="flex flex-wrap gap-2">
              {getAvailableLocales().map(locale => (
                <button
                  key={locale.code}
                  onClick={() => {
                    setLocale(locale.code)
                    setCurrentLocale(locale.code)
                    toast.success(`Language set to ${locale.name}`)
                  }}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium transition-all ${
                    currentLocale === locale.code
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {locale.name}
                </button>
              ))}
            </div>
          </Card>
        </motion.div>

        {/* Accessibility */}
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.13 }}>
          <Card className="p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Eyeglasses size={18} weight="fill" className="text-primary" />
              <Label className="font-bold">Accessibility</Label>
              {contrastMode !== 'off' && (
                <Badge variant="outline" className="text-xs">
                  {contrastMode === 'high' ? 'High contrast' : 'Increased contrast'}
                </Badge>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">Contrast mode</p>
              <div className="flex gap-2">
                {([
                  { value: 'off' as HighContrastMode, label: 'Off' },
                  { value: 'increased' as HighContrastMode, label: 'Increased' },
                  { value: 'high' as HighContrastMode, label: 'High' },
                ]).map(option => (
                  <button
                    key={option.value}
                    onClick={() => {
                      setHighContrastMode(option.value)
                      setContrastMode(option.value)
                      toast.success(`Contrast set to ${option.label}`)
                    }}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium transition-all ${
                      contrastMode === option.value
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-secondary text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between p-3 bg-secondary/50 rounded-lg">
              <div className="flex items-center gap-3">
                <Eye size={16} weight="fill" className="text-muted-foreground" />
                <div>
                  <p className="text-sm font-medium">Reduced Motion</p>
                  <p className="text-xs text-muted-foreground">
                    {prefersReducedMotion() ? 'Enabled (system setting)' : 'Disabled (system setting)'}
                  </p>
                </div>
              </div>
              <Badge variant="outline" className="text-xs">
                System
              </Badge>
            </div>
          </Card>
        </motion.div>

        {/* Install App */}
        {(canInstallPwa || !installState.isInstalled) && (
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.14 }}>
            <Card className="p-4 space-y-3 border-primary/20">
              <div className="flex items-center gap-2">
                <DownloadSimple size={18} weight="fill" className="text-primary" />
                <Label className="font-bold">Install App</Label>
              </div>
              {canInstallPwa ? (
                <>
                  <p className="text-xs text-muted-foreground">
                    Install Pulse for a faster, native-like experience with offline support.
                  </p>
                  <Button
                    size="sm"
                    onClick={async () => {
                      const accepted = await showInstallPrompt()
                      if (accepted) {
                        toast.success('App installed!')
                        setCanInstallPwa(false)
                      }
                    }}
                  >
                    <DownloadSimple size={14} className="mr-1" />
                    Install Pulse
                  </Button>
                </>
              ) : installState.isInstalled ? (
                <p className="text-xs text-muted-foreground flex items-center gap-2">
                  <Badge variant="outline" className="text-xs text-green-500 border-green-500/30">Installed</Badge>
                  Running as installed app
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {installState.platform === 'ios'
                    ? 'Tap the share button, then "Add to Home Screen" to install.'
                    : 'Use your browser menu to install this app.'}
                </p>
              )}
            </Card>
          </motion.div>
        )}

        {/* Offline Queue */}
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }}>
          <Card className="p-4 space-y-3 border-yellow-500/30">
            <div className="flex items-center gap-2">
              <WifiSlash size={18} weight="fill" className="text-yellow-500" />
              <Label className="font-bold">Offline Queue</Label>
              <Badge variant="outline" className="text-xs text-yellow-500 border-yellow-500/30">
                {offlineCount} pending
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Pulses queued while offline will sync when you're back online.
            </p>
            {queueRetryInfo.failedCount > 0 && queueRetryInfo.nextRetryInMs !== null && (
              <p className="text-xs text-muted-foreground">
                Next retry ETA: {Math.ceil(queueRetryInfo.nextRetryInMs / 1000)}s ({queueRetryInfo.failedCount} failed item{queueRetryInfo.failedCount > 1 ? 's' : ''})
              </p>
            )}
            <div className="text-xs text-muted-foreground space-y-1">
              <p>Last sync attempt: {queueSyncStatus.lastAttemptAt ? new Date(queueSyncStatus.lastAttemptAt).toLocaleTimeString() : 'Never'}</p>
              <p>Last result: {queueSyncStatus.lastSyncedCount} synced, {queueSyncStatus.lastFailedCount} failed</p>
              {queueSyncStatus.lastBatchDurationMs !== undefined && (
                <p>Batch duration: {queueSyncStatus.lastBatchDurationMs}ms</p>
              )}
            </div>
            <Button size="sm" variant="outline" onClick={handleClearOfflineQueue}>
              <Trash size={14} className="mr-1" />
              Clear Queue
            </Button>
          </Card>
        </motion.div>

        {/* Data & Account */}
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}>
          <Card className="p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Export size={18} weight="fill" className="text-primary" />
              <Label className="font-bold">Data & Account</Label>
            </div>

            <Button variant="outline" className="w-full justify-start" onClick={handleExportData}>
              <Export size={16} className="mr-2" />
              Export My Data
            </Button>

            <Separator />

            <div className="text-xs text-muted-foreground space-y-1">
              <p className="flex justify-between">
                <span>Account created</span>
                <span className="font-mono">{new Date(currentUser.createdAt).toLocaleDateString()}</span>
              </p>
              <p className="flex justify-between">
                <span>Friends</span>
                <span className="font-mono">{currentUser.friends.length}</span>
              </p>
              <p className="flex justify-between">
                <span>Favorites</span>
                <span className="font-mono">{currentUser.favoriteVenues?.length ?? 0}</span>
              </p>
            </div>
          </Card>
        </motion.div>
      </div>
    </div>
  )
}

const QUIET_HOURS_DEBOUNCE_MS = 450

function parseQuietHourInput(raw: string): { valid: boolean; value: number | null } {
  const trimmed = raw.trim()
  if (trimmed === '') return { valid: true, value: null }
  if (!/^\d+$/.test(trimmed)) return { valid: false, value: null }
  const hour = Number(trimmed)
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return { valid: false, value: null }
  return { valid: true, value: hour }
}

function WebPushLifecycleRow() {
  const [status, setStatus] = useState<WebPushStatus | 'loading'>('loading')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    void getWebPushStatus().then((result) => {
      if (!cancelled) setStatus(result.status)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const handleSubscribe = async () => {
    const vapid = readViteVapidPublicKey()
    if (!vapid) {
      setStatus('missing_vapid')
      toast.message(WEB_PUSH_COPY.missingKeys)
      return
    }
    setBusy(true)
    try {
      const result = await subscribeWebPush({
        vapidPublicKey: vapid,
        persist: async (subscription) => {
          await persistWebPushSubscription({
            endpoint: subscription.endpoint ?? '',
            keys: subscription.keys,
            timezone: detectBrowserTimeZone(),
          })
        },
      })
      if (!result.ok) {
        if (result.reason === 'denied') setStatus('denied')
        else if (result.reason === 'missing_vapid') setStatus('missing_vapid')
        else if (result.reason === 'unsupported') setStatus('unsupported')
        toast.error(result.message)
        return
      }
      setStatus('subscribed')
      toast.success('Web Push alerts enabled')
    } finally {
      setBusy(false)
    }
  }

  const handleUnsubscribe = async () => {
    setBusy(true)
    try {
      const result = await unsubscribeWebPush({
        remove: async (endpoint) => {
          await removeWebPushSubscription(endpoint)
        },
      })
      if (!result.ok) {
        toast.error(result.message)
        return
      }
      setStatus('unsubscribed')
      toast.success('Web Push alerts turned off')
    } finally {
      setBusy(false)
    }
  }

  const statusMeta: Record<WebPushStatus | 'loading', { badge: string; description: string }> = {
    loading: {
      badge: 'Checking',
      description: 'Checking browser notification permission and subscription.',
    },
    subscribed: {
      badge: 'Enabled',
      description: 'Receiving live surge, check-in, and evening alerts on this browser.',
    },
    unsubscribed: {
      badge: 'Off',
      description: 'Enable browser alerts for followed venues even when Pulse is closed.',
    },
    denied: {
      badge: 'Blocked',
      description: WEB_PUSH_COPY.denied,
    },
    missing_vapid: {
      badge: 'Not configured',
      description: WEB_PUSH_COPY.missingKeys,
    },
    unsupported: {
      badge: 'Unsupported',
      description: 'This browser cannot receive Web Push.',
    },
  }

  const current = statusMeta[status]

  return (
    <div
      className="flex flex-col gap-2 rounded-lg bg-secondary/50 p-3 sm:flex-row sm:items-center sm:justify-between"
      data-testid="web-push-lifecycle-row"
    >
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <p className="text-sm font-medium">Web Push Alerts</p>
          <Badge variant="outline" className="text-[11px]" data-testid="web-push-status-badge">
            {current.badge}
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground">{current.description}</p>
      </div>
      {status === 'subscribed' ? (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void handleUnsubscribe()}
          data-testid="web-push-unsubscribe"
        >
          {busy ? 'Turning off...' : 'Turn off'}
        </Button>
      ) : status === 'unsubscribed' ? (
        <Button
          size="sm"
          disabled={busy}
          onClick={() => void handleSubscribe()}
          data-testid="web-push-subscribe"
        >
          {busy ? 'Enabling...' : 'Enable'}
        </Button>
      ) : (
        <Button size="sm" variant="outline" disabled data-testid="web-push-unavailable">
          {status === 'loading' ? 'Checking...' : 'Unavailable'}
        </Button>
      )}
    </div>
  )
}

function SurgeQuietHoursFields() {
  const initial = readQuietHours()
  const [startText, setStartText] = useState<string>(() => (initial.start != null ? String(initial.start) : ''))
  const [endText, setEndText] = useState<string>(() => (initial.end != null ? String(initial.end) : ''))
  const [activeTimeZone, setActiveTimeZone] = useState<string>(() => detectBrowserTimeZone())
  const [errorText, setErrorText] = useState<string | null>(null)
  const userEditedRef = useRef(false)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    let cancelled = false
    void fetchQuietHoursFromServer().then((server) => {
      if (cancelled || userEditedRef.current || !server) return
      const next: QuietHours = { start: server.start, end: server.end }
      writeQuietHours(next)
      setStartText(server.start != null ? String(server.start) : '')
      setEndText(server.end != null ? String(server.end) : '')
      if (server.timezone) {
        setActiveTimeZone(server.timezone)
      }
      setErrorText(null)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    }
  }, [])

  const scheduleSave = (nextStartText: string, nextEndText: string) => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const parsedStart = parseQuietHourInput(nextStartText)
    const parsedEnd = parseQuietHourInput(nextEndText)
    if (!parsedStart.valid || !parsedEnd.valid) {
      setErrorText('Enter whole hours from 0 to 23, or leave both empty.')
      return
    }
    setErrorText(null)
    const next: QuietHours = { start: parsedStart.value, end: parsedEnd.value }
    const detectedTz = detectBrowserTimeZone()
    setActiveTimeZone(detectedTz)
    saveTimerRef.current = setTimeout(() => {
      writeQuietHours(next)
      void saveQuietHoursOnServer(next, detectedTz).then((ok) => {
        if (!ok) {
          toast.message('Quiet hours saved on this device', {
            description: 'They apply to Web Push after a subscription exists and the quiet-hours columns are applied. Missing VAPID keys stay a no-op.',
          })
        }
      })
    }, QUIET_HOURS_DEBOUNCE_MS)
  }

  return (
    <div className="space-y-2 rounded-lg bg-secondary/50 p-3" data-testid="surge-quiet-hours">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-foreground">Surge quiet hours</p>
        <Badge variant="outline" className="text-[11px] font-mono" data-testid="quiet-hours-timezone">
          {activeTimeZone}
        </Badge>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Local hours 0–23 ({activeTimeZone}). Leave both empty for none. 22 to 7 is overnight. {META_GLASSES_COMPANION_COPY.quietHoursNote}
      </p>
      <div className="flex gap-2">
        <label className="text-[11px] text-muted-foreground">
          Start
          <input
            aria-label="Quiet hours start"
            inputMode="numeric"
            value={startText}
            onChange={(event) => {
              userEditedRef.current = true
              const nextStart = event.target.value
              setStartText(nextStart)
              scheduleSave(nextStart, endText)
            }}
            className="mt-1 block h-9 w-20 rounded-md border border-border bg-background px-2 text-sm text-foreground"
          />
        </label>
        <label className="text-[11px] text-muted-foreground">
          End
          <input
            aria-label="Quiet hours end"
            inputMode="numeric"
            value={endText}
            onChange={(event) => {
              userEditedRef.current = true
              const nextEnd = event.target.value
              setEndText(nextEnd)
              scheduleSave(startText, nextEnd)
            }}
            className="mt-1 block h-9 w-20 rounded-md border border-border bg-background px-2 text-sm text-foreground"
          />
        </label>
      </div>
      {errorText && (
        <p role="alert" className="text-[11px] font-medium text-destructive">
          {errorText}
        </p>
      )}
    </div>
  )
}

function SettingRow({
  icon,
  label,
  description,
  children,
}: {
  icon: React.ReactNode
  label: string
  description: string
  children: React.ReactNode
}) {
  return (
    <div className="flex items-center justify-between p-3 bg-secondary/50 rounded-lg">
      <div className="flex items-center gap-3">
        {icon}
        <div>
          <p className="text-sm font-medium">{label}</p>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
      </div>
      {children}
    </div>
  )
}
