import { useMemo, useState } from 'react'
import { ENERGY_CONFIG } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Lightning,
  MapPin,
  Users,
  Fire,
  Compass,
  ArrowRight,
  Check,
  MagnifyingGlass,
  Crosshair,
} from '@phosphor-icons/react'
import { motion, AnimatePresence } from 'framer-motion'
import { isFeatureEnabled } from '@/lib/feature-flags'
import { applyReferralCode } from '@/lib/creators-client'
import { ALL_SEATTLE_TIP, COLD_START_HEADLINE, COLD_START_SUBLINE } from '@/lib/cold-start'
import {
  COAST_CITIES,
  DEFAULT_COAST_CITY_KEY,
  filterCoastCities,
  findNearestCoastCity,
  partitionPopularCoastCities,
  resolveSelectedCoastCity,
  type CoastCity,
} from '@/lib/coast-cities'
import { Platform } from '@/lib/platform'

export type OnboardingPermissionStatus = 'idle' | 'granted' | 'denied' | 'unsupported'

interface OnboardingFlowProps {
  onComplete: (preferences: OnboardingPreferences) => void
  initialMarketKey?: string
  cities?: readonly CoastCity[]
}

export interface OnboardingPreferences {
  selectedMarketKey: string
  favoriteCategories: string[]
  preferredTimes: string[]
  enableLocation: boolean
  enableNotifications: boolean
  locationPermissionStatus: OnboardingPermissionStatus
  notificationPermissionStatus: OnboardingPermissionStatus
}

const VENUE_CATEGORIES = [
  { id: 'bar', label: 'Bars & Pubs', emoji: '🍺' },
  { id: 'club', label: 'Nightclubs', emoji: '🪩' },
  { id: 'lounge', label: 'Lounges', emoji: '🍸' },
  { id: 'restaurant', label: 'Restaurants', emoji: '🍕' },
  { id: 'rooftop', label: 'Rooftop Bars', emoji: '🌆' },
  { id: 'live-music', label: 'Live Music', emoji: '🎵' },
  { id: 'sports-bar', label: 'Sports Bars', emoji: '🏈' },
  { id: 'cafe', label: 'Cafes', emoji: '☕' },
]

const TIME_PREFERENCES = [
  { id: 'happy-hour', label: 'Happy Hour', time: '4-7 PM', emoji: '🌅' },
  { id: 'dinner', label: 'Dinner Time', time: '7-9 PM', emoji: '🍽️' },
  { id: 'nightlife', label: 'Late Night', time: '9 PM - 2 AM', emoji: '🌙' },
  { id: 'weekend-brunch', label: 'Weekend Brunch', time: '10 AM - 2 PM', emoji: '🥂' },
]

const BASE_STEPS = ['welcome', 'city', 'categories', 'times', 'permissions'] as const
const CREATOR_STEP = 'referral' as const
const LAST_STEP = 'ready' as const

const STEPS = (isFeatureEnabled('creatorEconomy')
  ? [...BASE_STEPS, CREATOR_STEP, LAST_STEP]
  : [...BASE_STEPS, LAST_STEP]) as readonly ('welcome' | 'city' | 'categories' | 'times' | 'permissions' | 'referral' | 'ready')[]
type Step = typeof STEPS[number]

function permissionBadgeLabel(status: OnboardingPermissionStatus, requesting: boolean): string {
  if (requesting) return 'Requesting…'
  switch (status) {
    case 'granted':
      return 'Granted'
    case 'denied':
      return 'Denied'
    case 'unsupported':
      return 'Unsupported'
    default:
      return 'Optional'
  }
}

function permissionSummaryLabel(status: OnboardingPermissionStatus): string {
  switch (status) {
    case 'granted':
      return 'Granted'
    case 'denied':
      return 'Denied'
    case 'unsupported':
      return 'Unsupported'
    default:
      return 'Not enabled'
  }
}

function permissionBadgeClass(status: OnboardingPermissionStatus): string {
  switch (status) {
    case 'granted':
      return 'bg-primary/20 text-primary'
    case 'denied':
      return 'bg-amber-500/20 text-amber-300'
    case 'unsupported':
      return 'bg-secondary text-muted-foreground'
    default:
      return 'bg-secondary text-muted-foreground'
  }
}

export function OnboardingFlow({
  onComplete,
  initialMarketKey = DEFAULT_COAST_CITY_KEY,
  cities,
}: OnboardingFlowProps) {
  const availableCities = useMemo(
    () => (cities && cities.length > 0 ? cities : COAST_CITIES),
    [cities],
  )
  const initialCity = useMemo(
    () => resolveSelectedCoastCity(initialMarketKey, availableCities),
    [availableCities, initialMarketKey],
  )

  const [step, setStep] = useState<Step>('welcome')
  const [selectedMarketKey, setSelectedMarketKey] = useState<string>(initialCity.key)
  const [citySearch, setCitySearch] = useState('')
  const [locatingCity, setLocatingCity] = useState(false)
  const [cityLocationFeedback, setCityLocationFeedback] = useState<string | null>(null)
  const [selectedCategories, setSelectedCategories] = useState<string[]>([])
  const [selectedTimes, setSelectedTimes] = useState<string[]>([])
  const [locationStatus, setLocationStatus] = useState<OnboardingPermissionStatus>('idle')
  const [locationRequesting, setLocationRequesting] = useState(false)
  const [notificationStatus, setNotificationStatus] = useState<OnboardingPermissionStatus>('idle')
  const [notificationRequesting, setNotificationRequesting] = useState(false)
  const [referralCode, setReferralCode] = useState('')
  const [referralError, setReferralError] = useState<string | null>(null)
  const [referralSubmitting, setReferralSubmitting] = useState(false)

  const selectedCity = useMemo(
    () => resolveSelectedCoastCity(selectedMarketKey, availableCities),
    [availableCities, selectedMarketKey],
  )

  const trimmedCitySearch = citySearch.trim()
  const filteredCities = useMemo(
    () => filterCoastCities(availableCities, trimmedCitySearch),
    [availableCities, trimmedCitySearch],
  )
  const { popular: popularCities, other: otherCities } = useMemo(
    () => partitionPopularCoastCities(availableCities, 8),
    [availableCities],
  )

  const currentStepIndex = STEPS.indexOf(step)

  const nextStep = () => {
    const nextIndex = currentStepIndex + 1
    if (nextIndex < STEPS.length) {
      setStep(STEPS[nextIndex])
    }
  }

  const handleComplete = () => {
    onComplete({
      selectedMarketKey: selectedCity.key,
      favoriteCategories: selectedCategories,
      preferredTimes: selectedTimes,
      enableLocation: locationStatus === 'granted',
      enableNotifications: notificationStatus === 'granted',
      locationPermissionStatus: locationStatus,
      notificationPermissionStatus: notificationStatus,
    })
  }

  const toggleCategory = (id: string) => {
    setSelectedCategories(prev =>
      prev.includes(id) ? prev.filter(c => c !== id) : [...prev, id]
    )
  }

  const toggleTime = (id: string) => {
    setSelectedTimes(prev =>
      prev.includes(id) ? prev.filter(t => t !== id) : [...prev, id]
    )
  }

  const isGeolocationSupported = () =>
    Platform.isNative() || (typeof navigator !== 'undefined' && 'geolocation' in navigator && Boolean(navigator.geolocation))

  const handleDetectCity = async () => {
    if (!isGeolocationSupported()) {
      setLocationStatus('unsupported')
      setCityLocationFeedback("Location isn't supported in this browser. Pick a city below.")
      return
    }
    setLocatingCity(true)
    setCityLocationFeedback(null)
    try {
      const pos = await Platform.geolocation.getCurrentPosition()
      if (!pos) {
        setLocationStatus('denied')
        setCityLocationFeedback("Couldn't detect your location. Pick a city below.")
        return
      }
      const nearest = findNearestCoastCity(pos.coords.latitude, pos.coords.longitude, availableCities)
      if (nearest) {
        setSelectedMarketKey(nearest.key)
        setLocationStatus('granted')
        setCitySearch('')
        setCityLocationFeedback(`Selected nearest city: ${nearest.name}`)
      } else {
        setCityLocationFeedback("Couldn't match a nearby city. Pick one below.")
      }
    } catch {
      setLocationStatus('denied')
      setCityLocationFeedback("Couldn't detect your location. Pick a city below.")
    } finally {
      setLocatingCity(false)
    }
  }

  const handleRequestLocationPermission = async () => {
    if (!isGeolocationSupported()) {
      setLocationStatus('unsupported')
      return
    }
    setLocationRequesting(true)
    try {
      const pos = await Platform.geolocation.getCurrentPosition()
      setLocationStatus(pos ? 'granted' : 'denied')
    } catch {
      setLocationStatus('denied')
    } finally {
      setLocationRequesting(false)
    }
  }

  const handleRequestNotificationPermission = async () => {
    setNotificationRequesting(true)
    try {
      if (Platform.isNative()) {
        const result = await Platform.push.register()
        setNotificationStatus(result.granted ? 'granted' : 'denied')
      } else if (
        typeof Notification === 'undefined' ||
        typeof Notification.requestPermission !== 'function'
      ) {
        setNotificationStatus('unsupported')
      } else {
        const permission = await Notification.requestPermission()
        setNotificationStatus(permission === 'granted' ? 'granted' : 'denied')
      }
    } catch {
      setNotificationStatus('denied')
    } finally {
      setNotificationRequesting(false)
    }
  }

  const renderCityButton = (city: CoastCity) => {
    const isSelected = city.key === selectedCity.key
    return (
      <button
        key={city.key}
        type="button"
        aria-pressed={isSelected}
        onClick={() => {
          setSelectedMarketKey(city.key)
          setCityLocationFeedback(null)
        }}
        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left text-sm transition-all ${
          isSelected
            ? 'border-primary bg-primary/15 text-foreground'
            : 'border-border bg-card text-foreground hover:border-primary/40'
        }`}
      >
        <span className="min-w-0 truncate font-medium">{city.name}</span>
        {isSelected && <Check size={16} className="shrink-0 text-primary" />}
      </button>
    )
  }

  return (
    <main className="min-h-screen bg-background flex flex-col" aria-live="polite">
      {/* Progress bar */}
      {step !== 'welcome' && (
        <div className="px-6 pt-4">
          <div className="flex gap-1.5">
            {STEPS.slice(1).map((s, i) => (
              <div
                key={s}
                className={`h-1 flex-1 rounded-full transition-colors ${
                  i <= currentStepIndex - 1 ? 'bg-primary' : 'bg-secondary'
                }`}
              />
            ))}
          </div>
        </div>
      )}

      <div className="flex-1 flex items-center justify-center p-6">
        <AnimatePresence mode="wait">
          {step === 'welcome' && (
            <motion.div
              key="welcome"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, x: -100 }}
              className="text-center space-y-8 max-w-sm"
            >
              <div className="space-y-2">
                <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-primary">
                  <Lightning size={40} weight="fill" className="text-primary-foreground" />
                </div>
                <h1 className="mt-6 text-3xl font-bold tracking-tight">Welcome to Pulse</h1>
                <p className="text-2xl font-bold text-white">{COLD_START_HEADLINE}</p>
                <p className="text-foreground/75">
                  {COLD_START_SUBLINE}
                </p>
                <p className="text-xs text-muted-foreground">{ALL_SEATTLE_TIP}</p>
              </div>

              <div className="space-y-4">
                {Object.entries(ENERGY_CONFIG).map(([key, config]) => (
                  <div key={key} className="flex items-center gap-3 text-left">
                    <div
                      className="w-3 h-3 rounded-full"
                      style={{ backgroundColor: config.color }}
                    />
                    <span className="text-sm">
                      <span className="font-medium">{config.emoji} {config.label}</span>
                    </span>
                  </div>
                ))}
              </div>

              <Button size="lg" className="h-12 w-full rounded-full text-[15px] font-bold" onClick={nextStep}>
                Get Started
                <ArrowRight size={18} className="ml-2" />
              </Button>
              <Button variant="ghost" className="h-12 w-full" onClick={handleComplete}>Explore as a guest</Button>
            </motion.div>
          )}

          {step === 'city' && (
            <motion.div
              key="city"
              initial={{ opacity: 0, x: 100 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -100 }}
              className="space-y-5 max-w-sm w-full"
            >
              <div className="text-center space-y-2">
                <MapPin size={32} weight="fill" className="text-primary mx-auto" />
                <h2 className="text-2xl font-bold">Choose your city</h2>
                <p className="text-sm text-foreground/75">
                  Pick one of 50 U.S. markets or jump straight to the nearest city
                </p>
              </div>

              <Button
                type="button"
                variant="outline"
                size="lg"
                className="w-full justify-center gap-2"
                disabled={locatingCity}
                onClick={handleDetectCity}
              >
                <Crosshair size={18} weight="bold" className="text-primary" />
                {locatingCity ? 'Finding nearest city…' : 'Use my location'}
              </Button>

              {cityLocationFeedback && (
                <p className="text-xs text-center text-muted-foreground" role="status">
                  {cityLocationFeedback}
                </p>
              )}

              <div className="relative">
                <MagnifyingGlass
                  size={16}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  type="search"
                  aria-label="Search cities"
                  placeholder="Search city or state (e.g. Austin)"
                  value={citySearch}
                  onChange={(e) => setCitySearch(e.target.value)}
                  className="pl-9"
                />
              </div>

              <div className="max-h-60 overflow-y-auto space-y-4 pr-1" data-testid="onboarding-city-list">
                {trimmedCitySearch ? (
                  filteredCities.length > 0 ? (
                    <div className="grid grid-cols-1 gap-2">
                      {filteredCities.map(renderCityButton)}
                    </div>
                  ) : (
                    <p className="py-4 text-center text-sm text-muted-foreground">
                      No cities matching &ldquo;{trimmedCitySearch}&rdquo;
                    </p>
                  )
                ) : (
                  <>
                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Top cities
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        {popularCities.map(renderCityButton)}
                      </div>
                    </div>
                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        All cities
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        {otherCities.map(renderCityButton)}
                      </div>
                    </div>
                  </>
                )}
              </div>

              <div className="space-y-2">
                <p className="text-center text-xs text-muted-foreground">
                  Selected market: <span className="font-semibold text-foreground">{selectedCity.name}</span>
                </p>
                <Button size="lg" className="w-full" onClick={nextStep}>
                  Continue
                  <ArrowRight size={18} className="ml-2" />
                </Button>
              </div>
            </motion.div>
          )}

          {step === 'categories' && (
            <motion.div
              key="categories"
              initial={{ opacity: 0, x: 100 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -100 }}
              className="space-y-6 max-w-sm w-full"
            >
              <div className="text-center space-y-2">
                <Compass size={32} weight="fill" className="text-primary mx-auto" />
                <h2 className="text-2xl font-bold">What's your scene?</h2>
                <p className="text-sm text-foreground/75">
                  Pick your favorite types of venues (select at least 1)
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {VENUE_CATEGORIES.map(cat => {
                  const isSelected = selectedCategories.includes(cat.id)
                  return (
                    <motion.button
                      key={cat.id}
                      type="button"
                      whileTap={{ scale: 0.95 }}
                      onClick={() => toggleCategory(cat.id)}
                      className={`relative p-4 rounded-xl border text-left transition-all ${
                        isSelected
                          ? 'border-primary bg-primary/10'
                          : 'border-border bg-card hover:border-primary/30'
                      }`}
                    >
                      <span className="text-2xl">{cat.emoji}</span>
                      <p className="text-sm font-medium mt-2">{cat.label}</p>
                      {isSelected && (
                        <Check size={16} className="text-primary absolute top-2 right-2" />
                      )}
                    </motion.button>
                  )
                })}
              </div>

              <Button
                size="lg"
                className="w-full"
                onClick={nextStep}
                disabled={selectedCategories.length === 0}
              >
                Continue
                <ArrowRight size={18} className="ml-2" />
              </Button>
            </motion.div>
          )}

          {step === 'times' && (
            <motion.div
              key="times"
              initial={{ opacity: 0, x: 100 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -100 }}
              className="space-y-6 max-w-sm w-full"
            >
              <div className="text-center space-y-2">
                <Fire size={32} weight="fill" className="text-accent mx-auto" />
                <h2 className="text-2xl font-bold">When do you go out?</h2>
                <p className="text-sm text-foreground/75">
                  We'll tailor recommendations to your schedule
                </p>
              </div>

              <div className="space-y-3">
                {TIME_PREFERENCES.map(time => {
                  const isSelected = selectedTimes.includes(time.id)
                  return (
                    <motion.button
                      key={time.id}
                      type="button"
                      whileTap={{ scale: 0.97 }}
                      onClick={() => toggleTime(time.id)}
                      className={`w-full p-4 rounded-xl border flex items-center gap-4 transition-all ${
                        isSelected
                          ? 'border-primary bg-primary/10'
                          : 'border-border bg-card hover:border-primary/30'
                      }`}
                    >
                      <span className="text-2xl">{time.emoji}</span>
                      <div className="text-left flex-1">
                        <p className="font-medium text-sm">{time.label}</p>
                        <p className="text-xs text-muted-foreground">{time.time}</p>
                      </div>
                      {isSelected && <Check size={18} className="text-primary" />}
                    </motion.button>
                  )
                })}
              </div>

              <Button size="lg" className="w-full" onClick={nextStep}>
                {selectedTimes.length > 0 ? 'Continue' : 'Skip'}
                <ArrowRight size={18} className="ml-2" />
              </Button>
            </motion.div>
          )}

          {step === 'permissions' && (
            <motion.div
              key="permissions"
              initial={{ opacity: 0, x: 100 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -100 }}
              className="space-y-6 max-w-sm w-full"
            >
              <div className="text-center space-y-2">
                <MapPin size={32} weight="fill" className="text-primary mx-auto" />
                <h2 className="text-2xl font-bold">Enable permissions</h2>
                <p className="text-sm text-foreground/75">
                  Optional — turn these on for live nearby distance and alerts
                </p>
              </div>

              <div className="space-y-3">
                <button
                  type="button"
                  disabled={locationRequesting}
                  onClick={handleRequestLocationPermission}
                  className={`w-full p-4 rounded-xl border flex items-center gap-4 transition-all ${
                    locationStatus === 'granted'
                      ? 'border-primary bg-primary/10'
                      : locationStatus === 'denied'
                        ? 'border-amber-500/40 bg-card'
                        : 'border-border bg-card hover:border-primary/30'
                  }`}
                >
                  <div className={`p-3 rounded-full ${locationStatus === 'granted' ? 'bg-primary/20' : 'bg-secondary'}`}>
                    <MapPin
                      size={24}
                      weight="fill"
                      className={locationStatus === 'granted' ? 'text-primary' : 'text-muted-foreground'}
                    />
                  </div>
                  <div className="text-left flex-1 min-w-0">
                    <p className="font-medium text-sm">Location Access</p>
                    <p className="text-xs text-muted-foreground">
                      {locationStatus === 'denied'
                        ? 'Permission denied — you can still browse without GPS'
                        : locationStatus === 'unsupported'
                          ? "Location isn't supported in this browser"
                          : 'Find venues near you'}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${permissionBadgeClass(locationStatus)}`}
                  >
                    {permissionBadgeLabel(locationStatus, locationRequesting)}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={notificationRequesting}
                  onClick={handleRequestNotificationPermission}
                  className={`w-full p-4 rounded-xl border flex items-center gap-4 transition-all ${
                    notificationStatus === 'granted'
                      ? 'border-primary bg-primary/10'
                      : notificationStatus === 'denied'
                        ? 'border-amber-500/40 bg-card'
                        : 'border-border bg-card hover:border-primary/30'
                  }`}
                >
                  <div className={`p-3 rounded-full ${notificationStatus === 'granted' ? 'bg-accent/20' : 'bg-secondary'}`}>
                    <Users
                      size={24}
                      weight="fill"
                      className={notificationStatus === 'granted' ? 'text-accent' : 'text-muted-foreground'}
                    />
                  </div>
                  <div className="text-left flex-1 min-w-0">
                    <p className="font-medium text-sm">Notifications</p>
                    <p className="text-xs text-muted-foreground">
                      {notificationStatus === 'denied'
                        ? 'Permission denied — you can enable alerts later'
                        : notificationStatus === 'unsupported'
                          ? "Notifications aren't supported in this browser"
                          : 'Know when friends or venues are popping'}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${permissionBadgeClass(notificationStatus)}`}
                  >
                    {permissionBadgeLabel(notificationStatus, notificationRequesting)}
                  </span>
                </button>
              </div>

              <Button size="lg" className="w-full" onClick={nextStep}>
                Continue
                <ArrowRight size={18} className="ml-2" />
              </Button>
            </motion.div>
          )}

          {step === 'referral' && (
            <motion.div
              key="referral"
              initial={{ opacity: 0, x: 100 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -100 }}
              className="space-y-6 max-w-sm w-full"
            >
              <div className="text-center space-y-2">
                <Fire size={32} weight="fill" className="text-primary mx-auto" />
                <h2 className="text-2xl font-bold">Got a referral code?</h2>
                <p className="text-sm text-muted-foreground">
                  Optional. Give a creator credit for sending you here.
                </p>
              </div>
              <div className="space-y-2">
                <Input
                  id="referral-code"
                  aria-label="Referral code"
                  placeholder="ABCDEF"
                  value={referralCode}
                  onChange={(e) => {
                    setReferralCode(e.target.value.toUpperCase())
                    setReferralError(null)
                  }}
                  maxLength={8}
                  autoCapitalize="characters"
                />
                {referralError && (
                  <p className="text-xs text-red-400" role="alert">{referralError}</p>
                )}
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="lg"
                  className="flex-1"
                  onClick={nextStep}
                >
                  Skip
                </Button>
                <Button
                  size="lg"
                  className="flex-1"
                  disabled={referralCode.length < 6 || referralSubmitting}
                  onClick={async () => {
                    setReferralSubmitting(true)
                    try {
                      await applyReferralCode(referralCode)
                      nextStep()
                    } catch (e) {
                      setReferralError((e as Error).message)
                    } finally {
                      setReferralSubmitting(false)
                    }
                  }}
                >
                  {referralSubmitting ? 'Applying...' : 'Apply'}
                </Button>
              </div>
            </motion.div>
          )}

          {step === 'ready' && (
            <motion.div
              key="ready"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className="text-center space-y-6 max-w-sm w-full"
            >
              <motion.div
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', delay: 0.2, stiffness: 200 }}
                className="mx-auto flex h-24 w-24 items-center justify-center rounded-full bg-primary"
              >
                <Check size={48} weight="bold" className="text-primary-foreground" />
              </motion.div>

              <div className="space-y-3">
                <h2 className="text-2xl font-bold tracking-tight">{COLD_START_HEADLINE}</h2>
                <p className="text-muted-foreground">
                  {COLD_START_SUBLINE}
                </p>
                <section
                  aria-label="Setup summary"
                  data-testid="onboarding-ready-summary"
                  className="mx-auto w-full rounded-2xl border border-border bg-card p-4 text-left space-y-2.5"
                >
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">City</span>
                    <span className="font-semibold text-foreground">{selectedCity.name}</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Location</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${permissionBadgeClass(locationStatus)}`}
                    >
                      {permissionSummaryLabel(locationStatus)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Notifications</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${permissionBadgeClass(notificationStatus)}`}
                    >
                      {permissionSummaryLabel(notificationStatus)}
                    </span>
                  </div>
                </section>
                <p className="text-xs text-muted-foreground">{ALL_SEATTLE_TIP}</p>
              </div>

              <div className="space-y-2 text-sm text-foreground/75">
                {selectedCategories.length > 0 && (
                  <p>{selectedCategories.length} venue type{selectedCategories.length > 1 ? 's' : ''} selected</p>
                )}
                {selectedTimes.length > 0 && (
                  <p>{selectedTimes.length} time preference{selectedTimes.length > 1 ? 's' : ''} set</p>
                )}
              </div>

              <Button size="lg" className="h-12 w-full rounded-full text-[15px] font-bold" onClick={handleComplete}>
                Start Exploring
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </main>
  )
}
