import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  ArrowUpRight,
  BookmarkSimple,
  MagnifyingGlass,
  MapPin,
  Sparkle,
  Check,
  Plus,
} from '@phosphor-icons/react'
import { useLocalPreference } from '@/hooks/use-local-preference'
import { LivePulseTimeline } from './LivePulseTimeline'
import { getLiveNowReviews } from '@/lib/live-reviews'
import { useAppState } from '@/hooks/use-app-state'
import { useAppHandlers } from '@/hooks/use-app-handlers'
import { useSupabaseAuth } from '@/hooks/use-supabase-auth'
import { useCurrentTime } from '@/hooks/use-current-time'
import { rankCity, readTaste, scenes, type Scene, type PickRow } from '@/lib/discovery'
import { venueMapsHref } from '@/lib/venue-maps'
import {
  isWalkable,
  legLabel,
  orderStops,
  planNight,
  REPORT_HOLDS,
  routeHref,
  scheduleNight,
} from '@/lib/night-plan'
import { nightCalendar } from '@/lib/night-calendar'
import {
  defaultAt,
  eveningAhead,
  hourLabel,
  hourOptions,
  nightLabel,
  nightOptions,
  readNight,
  type PlannedNight,
} from '@/lib/plan-time'
import { buildAuthPath } from '@/lib/auth-return-intent'
import { resolveSelectedCoastCity } from '@/lib/coast-cities'
import { isFeatureEnabled } from '@/lib/feature-flags'
import { hasSupabaseConfig, supabase } from '@/lib/supabase'
import { listCatalogEvents } from '@/lib/data/events'
import { CoastCitySwitcher } from './CoastCitySwitcher'
import { NightBallot } from './NightBallot'
import { InstallAffordance } from './InstallAffordance'
import { PushNotifyAffordance } from './PushNotifyAffordance'
import {
  isPushNotifyDismissed,
  readPushNotifyTrigger,
  clearPushNotifyTrigger,
} from '@/lib/push-notify-affordance'
import { readViteVapidPublicKey } from '@/lib/web-push-client'
import type { ProposedPlan } from './ai-concierge/PlanPreviewCard'
const StreetMap = lazy(() => import('./StreetMap'))
const Concierge = lazy(() =>
  import('./ai-concierge/ConciergeChatSheet').then((m) => ({
    default: m.ConciergeChatSheet,
  })),
)
const chip =
  'inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-full border border-border bg-card px-3 text-sm font-medium aria-pressed:border-primary aria-pressed:bg-primary/15 aria-pressed:text-primary'
const primary =
  'inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-sm font-bold text-primary-foreground'
const reportModes: readonly string[] = ['Live', 'Buzzing', 'Electric']
const modes = ['For you', 'Open now', 'Near me', 'Live', 'Scheduled', 'Saved', 'Buzzing', 'Electric'] as const

async function copy(value: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast.success('Copied to clipboard')
  } catch {
    window.prompt('Copy this plan', value)
  }
}

function Door({ info }: { info: PickRow['info'] }) {
  const facts = [
    info.wait != null && info.wait + ' min wait',
    info.cover != null && (info.cover === 0 ? 'No cover' : '$' + info.cover + ' cover'),
    info.crowd != null && info.crowd + '% full',
    info.doorAge != null && 'Door update ' + info.doorAge + 'm ago',
  ].filter(Boolean)
  if (!facts.length) return null
  return <p className="text-xs text-muted-foreground">{facts.join(' · ')}</p>
}

function saveCalendar(content: string) {
  const href = URL.createObjectURL(new Blob([content], { type: 'text/calendar' }))
  const link = document.createElement('a')
  link.href = href
  link.download = 'my-night.ics'
  link.click()
  setTimeout(() => URL.revokeObjectURL(href), 10000)
}

function Hours({ hours, planned }: { hours: PickRow['hours']; planned: boolean }) {
  if (hours.state === 'closed')
    return <span className="text-muted-foreground">{planned ? 'Closed that night' : hours.label}</span>
  if (hours.state === 'unknown') return <span className="text-muted-foreground">Hours not listed</span>
  const closingSoon = hours.state === 'open' && hours.closesIn < 60
  return (
    <span
      className={
        hours.state !== 'open'
          ? 'text-muted-foreground'
          : closingSoon
            ? 'font-semibold text-amber-300'
            : 'font-semibold text-emerald-300'
      }
    >
      {closingSoon ? hours.label.replace('Open until', 'Closing at') : hours.label}
    </span>
  )
}

export default function CityDiscovery({ mapMode }: { mapMode: boolean }) {
  const {
    visibleVenues,
    moderatedPulses,
    pulsesWithUsers,
    coastCities,
    selectedMarketKey,
    setSelectedMarketKey,
    realtimeLocation,
    favoriteVenues,
    followedVenues,
    currentUser,
    isFavorite,
    setSelectedVenue,
    catalogReady,
  } = useAppState()
  const { handleToggleFavorite, handleCreatePulse } = useAppHandlers()
  const { session, isPlaceholder } = useSupabaseAuth()
  const user = isPlaceholder ? undefined : session?.user?.id
  const [pushOffered, setPushOffered] = useState(() => readPushNotifyTrigger() !== 'none')
  useEffect(() => {
    setPushOffered(readPushNotifyTrigger() !== 'none')
  }, [followedVenues, user])
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const now = useCurrentTime(30000)
  const city = resolveSelectedCoastCity(selectedMarketKey, coastCities)
  const [taste] = useState(readTaste)
  const [guestRaw, setGuestRaw] = useLocalPreference<string>('pulse.guestSaved', '[]')
  const guestSaved = useMemo<string[]>(() => {
    try {
      const ids = JSON.parse(guestRaw ?? '[]')
      return Array.isArray(ids) ? ids.filter((x) => typeof x === 'string') : []
    } catch {
      return []
    }
  }, [guestRaw])
  function toggleSaved(id: string) {
    if (user) {
      handleToggleFavorite(id)
      return
    }
    setGuestRaw(
      JSON.stringify(guestSaved.includes(id) ? guestSaved.filter((v) => v !== id) : [...guestSaved, id]),
    )
  }
  const [chosenMode, setMode] = useState<(typeof modes)[number]>('For you')
  const [scene, setScene] = useState<Scene | ''>('')
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(15)
  const [chat, setChat] = useState(false)
  const [saving, setSaving] = useState(false)
  const [chatId] = useState(() => crypto.randomUUID())
  const [plan, setPlan] = useState<ProposedPlan | null>(() => {
    try {
      return JSON.parse(localStorage.getItem('pulse.plan.' + city.key + '.' + user) ?? 'null')
    } catch {
      return null
    }
  })
  const compose = params.has('post')
  const poll = params.get('poll')
  const picked = [...new Set((params.get('picks') ?? '').split(',').filter(Boolean))].slice(0, 4)
  const focus = params.get('here')
  const requested = readNight(params.get('at'), now, city.timeZone)
  const night = requested === 'passed' || compose ? null : requested
  // Nobody can report from a night that has not happened.
  const mode = night && reportModes.includes(chosenMode) ? 'For you' : chosenMode
  const { data: events = [], isError } = useQuery({
    queryKey: ['discovery-events', city.key, visibleVenues.map((v) => v.id)],
    queryFn: () => listCatalogEvents(visibleVenues.map((v) => v.id)),
    enabled: hasSupabaseConfig && visibleVenues.length > 0,
    staleTime: 60000,
    refetchInterval: 120000,
    retry: 1,
  })
  const saved = useMemo(
    () => (user ? [...favoriteVenues, ...followedVenues].map((v) => v.id) : guestSaved),
    [user, guestSaved, favoriteVenues, followedVenues],
  )
  const rankFor = useCallback(
    (when: Date, planned: boolean) =>
      rankCity(
        visibleVenues,
        moderatedPulses,
        events,
        when,
        city.timeZone,
        {
          ...taste,
          favoriteCategories: taste.favoriteCategories.length
            ? taste.favoriteCategories
            : (currentUser?.favoriteCategories ?? []),
        },
        saved,
        realtimeLocation,
        planned,
      ),
    [visibleVenues, moderatedPulses, events, city.timeZone, taste, currentUser, saved, realtimeLocation],
  )
  // A number, so a planned night is not ranked again each time the clock ticks.
  const when = (night?.start ?? now).getTime()
  const planned = night != null
  const rows = useMemo(() => rankFor(new Date(when), planned), [rankFor, when, planned])
  const matches = useCallback(
    ({ v, tags, shows, info, distance, hours }: PickRow, view = mode) => {
      if (!compose && scene && !tags.includes(scene)) return false
      if (
        q &&
        ![v.name, v.category, v.neighborhood, v.location.address, ...shows.map((e) => e.title)]
          .join(' ')
          .toLowerCase()
          .includes(q.trim().toLowerCase())
      )
        return false
      if (compose) return true
      switch (view) {
        case 'Live':
          return info.score != null
        case 'Scheduled':
          return shows.length > 0
        case 'Saved':
          return saved.includes(v.id)
        case 'Open now':
          return hours.state === 'open'
        case 'Near me':
          return distance != null && distance < 10
        case 'Electric':
        case 'Buzzing':
          return info.label === view
        default:
          return true
      }
    },
    [q, scene, mode, saved, compose],
  )
  const filtered = useMemo(() => {
    const results = rows.filter((row) => matches(row))
    if (!compose && mode === 'Near me') results.sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0))
    if (focus) results.sort((a, b) => Number(b.v.id === focus) - Number(a.v.id === focus))
    return results
  }, [rows, matches, mode, focus, compose])
  const liveFeed = useMemo(() => {
    const ids = new Set(filtered.map((r) => r.v.id))
    return mode === 'Live' ? getLiveNowReviews(pulsesWithUsers.filter((p) => ids.has(p.venueId))) : []
  }, [filtered, mode, pulsesWithUsers])
  const choices = picked.flatMap((id) => rows.filter((r) => r.v.id === id))
  const open = (id: string) => {
    const venue = visibleVenues.find((v) => v.id === id)
    if (!venue) return
    if (compose) {
      handleCreatePulse(id)
      return
    }
    setSelectedVenue(venue)
    navigate('/venue/' + id, { state: { fromDiscovery: true } })
  }
  function select(ids: string[], at?: string) {
    const next = new URLSearchParams(params)
    next.delete('poll')
    if (at) next.set('at', at)
    if (ids.length) {
      next.set('picks', ids.join(','))
      next.set('city', city.key)
    } else next.delete('picks')
    setParams(next, { replace: true })
  }
  function goAt(at: string | null) {
    const next = new URLSearchParams(params)
    if (at) {
      next.set('at', at)
      next.set('city', city.key)
    } else next.delete('at')
    setParams(next, { replace: true })
  }
  function suggest() {
    const evening = night ? null : eveningAhead(now, city.timeZone)
    const view = reportModes.includes(mode) ? 'For you' : mode
    const plan = evening
      ? planNight(rankFor(evening.start, true).filter((row) => matches(row, view)))
      : suggested
    if (plan.length) select(plan.map((r) => r.v.id), evening?.at)
    else toast.error('Nothing listed as open fits these filters. Try another time or scene.')
  }
  async function startPoll() {
    if (!user) {
      navigate(buildAuthPath(location.pathname + location.search))
      return
    }
    setSaving(true)
    try {
      const { data, error } = await supabase.rpc('start_night_poll', {
        choices: choices.map((r) => r.v.id),
      })
      if (error || !data) throw error
      const link = new URL(location.href)
      link.searchParams.set('poll', data)
      setParams(link.searchParams)
      await copy(link.href)
    } catch {
      toast.error('Could not start voting. You can still copy the shortlist.')
    } finally {
      setSaving(false)
    }
  }
  const live = rows.filter((r) => r.info.score != null)
  const openCount = rows.filter((r) => r.hours.state === 'open').length
  const suggested = useMemo(() => planNight(filtered), [filtered])
  const stops = scheduleNight(choices, new Date(when), city.timeZone)
  const isShut = (i: number) =>
    (stops[i].hours.state === 'closed' || stops[i].hours.state === 'later') &&
    (choices[i].info.score == null || stops[i].arrive.getTime() - when >= REPORT_HOLDS * 60000)
  const reordered = choices.some((_, i) => isShut(i)) ? orderStops(choices) : null
  const planName = (n: PlannedNight) =>
    nightLabel(n.date, now, city.timeZone, 'long') + ' at ' + hourLabel(n.hour)
  const pickUrl = location.pathname + location.search
  const displayTime = (iso: string) =>
    new Date(iso).toLocaleTimeString('en-US', {
      timeZone: city.timeZone,
      hour: 'numeric',
      minute: '2-digit',
    })
  useEffect(() => {
    setLimit(15)
  }, [mode, q, scene])
  return (
    <div className="mx-auto max-w-2xl space-y-4 px-4 pb-14 pt-[calc(1.25rem+env(safe-area-inset-top,0px))]">
      <header className="flex items-center justify-between gap-2">
        <div>
          <p className="text-sm font-bold tracking-wider text-primary">PULSE</p>
          <h1 className="text-3xl font-bold tracking-tight">
            {compose
              ? 'Post a pulse'
              : mapMode
                ? 'Map'
                : night
                  ? nightLabel(night.date, now, city.timeZone, 'long')
                  : 'Tonight'}
          </h1>
        </div>
        <div className="min-w-0 text-right">
          <CoastCitySwitcher
            value={city.key}
            cities={coastCities}
            onChange={(key) => {
              setParams(compose ? { post: '1' } : night ? { at: night.at, city: key } : {})
              setSelectedMarketKey(key)
            }}
          />
          <p className="mt-1 text-xs text-muted-foreground">
            {now.toLocaleString('en-US', {
              timeZone: city.timeZone,
              weekday: 'short',
              hour: 'numeric',
              minute: '2-digit',
              timeZoneName: 'short',
            })}
          </p>
        </div>
      </header>
      {compose ? (
        <p>Choose the venue you’re at to report its energy.</p>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm">
            {openCount > 0 && (
              <strong>
                {openCount} open {night ? 'at ' + hourLabel(night.hour) : 'now · '}
              </strong>
            )}
            {night ? null : live.length ? <strong>{live.length} with live reports</strong> : 'No live ratings yet'}
            <br />
            <span className="text-xs text-muted-foreground">
              {catalogReady ? `${rows.length} listings · ${city.city}` : `Loading listings · ${city.city}`}
            </span>
          </p>
          <button
            className={primary}
            onClick={() =>
              choices.length ? document.getElementById('night-plan')?.scrollIntoView() : suggest()
            }
            disabled={!rows.length && !choices.length}
          >
            <Sparkle />
            {choices.length ? 'View plan' : 'Plan my night'}
          </button>
        </div>
      )}
      {!compose && (
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
            <label className="flex flex-1 items-center justify-between gap-2">
              When?
              <select
                className="h-11 min-w-0 flex-1 rounded-xl border bg-card px-3 text-base sm:text-sm"
                value={night?.date ?? ''}
                onChange={(e) =>
                  goAt(e.target.value ? defaultAt(e.target.value, now, city.timeZone, night?.hour) : null)
                }
              >
                <option value="">Right now</option>
                {nightOptions(now, city.timeZone, night).map(({ date, label }) => (
                  <option key={date} value={date}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {night && (
              <select
                aria-label="Start time"
                className="h-11 rounded-xl border bg-card px-3 text-base sm:text-sm"
                value={night.at}
                onChange={(e) => goAt(e.target.value)}
              >
                {hourOptions(night, now, city.timeZone).map(({ at, label }) => (
                  <option key={at} value={at}>
                    {label}
                  </option>
                ))}
              </select>
            )}
          </div>
          {requested === 'passed' && (
            <p role="status" className="text-xs text-muted-foreground">
              That night has passed, so this shows what is open now.
            </p>
          )}
        </div>
      )}
      {mode === 'Live' && liveFeed.length > 0 && !mapMode && (
        <LivePulseTimeline pulses={liveFeed} venues={visibleVenues} onVenueClick={(v) => open(v.id)} />
      )}
      {poll && <NightBallot id={poll} rows={rows} user={user} />}
      {!!choices.length && !compose && (
        <section id="night-plan" className="space-y-3 rounded-2xl border border-primary/40 bg-card p-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">My night · {choices.length}/4</h2>
            <button className="min-h-10 text-sm underline" onClick={() => select([])}>
              Clear
            </button>
          </div>
          {night && <p className="text-sm text-muted-foreground">{planName(night)}</p>}
          <ol className="divide-y divide-border">
            {choices.map(({ v, info }, i) => (
              <li key={v.id} className="flex items-start justify-between gap-3 py-2">
                <div className="min-w-0">
                  {i > 0 && (
                    <p className="text-xs text-muted-foreground">
                      {legLabel(choices[i - 1].v.location, v.location)}
                    </p>
                  )}
                  <button className="min-h-9 text-left font-semibold" onClick={() => open(v.id)}>
                    {i + 1}. {v.name}
                  </button>
                  <p className="text-xs">
                    <strong>{displayTime(stops[i].arrive.toISOString())}</strong>
                    {' · '}
                    {v.category ? v.category + ' · ' : ''}
                    <Hours hours={stops[i].hours} planned={planned} />
                    {info.score != null && ' · Live · ' + info.label}
                  </p>
                  {isShut(i) && (
                    <p className="text-xs font-semibold text-amber-300">
                      Not open when you’d arrive
                    </p>
                  )}
                  <Door info={info} />
                </div>
                <button
                  className="min-h-11 shrink-0 px-2 text-xs text-primary"
                  aria-label={'Remove ' + v.name}
                  onClick={() => select(picked.filter((id) => id !== v.id))}
                >
                  Remove
                </button>
              </li>
            ))}
          </ol>
          <p className="text-xs text-muted-foreground">
            Times allow about 75 minutes at each stop. Hours come from public listings, so check with the venue before heading out.
          </p>
          <div className="flex flex-wrap gap-2">
            {reordered && (
              <button className={primary} onClick={() => select(reordered.map((r) => r.v.id))}>
                Reorder to fit hours
              </button>
            )}
            {choices.length >= 2 && (
              <a
                className={primary}
                href={routeHref(choices.map((r) => r.v.location))}
                target="_blank"
                rel="noreferrer"
              >
                <MapPin />
                {isWalkable(choices.map((r) => r.v.location)) ? 'Walking route' : 'Route'}
              </a>
            )}
            <button className={chip} onClick={() => copy(location.href)}>
              Copy plan link
            </button>
            <button
              className={chip}
              onClick={() => saveCalendar(nightCalendar(choices, stops, location.href))}
            >
              Add to calendar
            </button>
            {choices.length >= 2 && (
              <button className={chip} disabled={saving} onClick={startPoll}>
                {user ? 'Start group vote' : 'Sign in to vote'}
              </button>
            )}
            {isFeatureEnabled('aiConcierge') && (
              <button
                className={primary}
                onClick={() => (user ? setChat(true) : navigate(buildAuthPath(pickUrl)))}
              >
                {user ? 'Ask AI to refine' : 'Sign in for AI planning'}
              </button>
            )}
          </div>
        </section>
      )}
      {plan && (
        <section className="rounded-2xl border p-4">
          <h2 className="font-bold">Saved itinerary</h2>
          {plan.stops.map((s, i) => (
            <p key={i}>
              {s.venueName} · {displayTime(s.arrivalTime)}
            </p>
          ))}
          <button
            className={chip}
            onClick={() =>
              copy(plan.stops.map((s) => s.venueName + ' · ' + displayTime(s.arrivalTime)).join('\n'))
            }
          >
            Copy itinerary
          </button>
        </section>
      )}
      {chat && isFeatureEnabled('aiConcierge') && (
        <Suspense fallback={<p>Opening planner…</p>}>
          <Concierge
            open
            onOpenChange={setChat}
            sessionId={chatId}
            authToken={session?.access_token}
            userLocation={{ lat: city.lat, lng: city.lng }}
            city={city.city}
            shortlist={choices.map((r) => r.v.name)}
            onSavePlan={async (p) => {
              localStorage.setItem('pulse.plan.' + city.key + '.' + user, JSON.stringify(p))
              setPlan(p)
              toast.success('Saved on this device')
            }}
            onShareWithCrew={(p) =>
              void copy(p.stops.map((s) => s.venueName + ' · ' + displayTime(s.arrivalTime)).join('\n'))
            }
          />
        </Suspense>
      )}
      <label className="flex min-h-12 items-center gap-2 rounded-xl border border-border bg-card px-3">
        <MagnifyingGlass size={20} />
        <input
          className="min-w-0 flex-1 bg-transparent text-base outline-none"
          type="search"
          aria-label="Search venues and events"
          placeholder={'Search ' + city.city + ' venues and events'}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </label>
      {!compose && (
        <>
          <div className="flex flex-wrap gap-2 pb-1">
            {modes.filter((m) => !night || !reportModes.includes(m)).map((m) => (
              <button key={m} className={chip} aria-pressed={m === mode} onClick={() => setMode(m)}>
                {m === 'Open now' && night ? 'Open at ' + hourLabel(night.hour) : m}
              </button>
            ))}
          </div>
          <label className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium">
            What’s your scene?
            <select
              value={scene}
              onChange={(e) => setScene(e.target.value as Scene | '')}
              className="h-11 rounded-xl border bg-card px-3 text-base sm:text-sm"
            >
              <option value="">All scenes</option>
              {Object.entries(scenes).map(([k, [name]]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      {mapMode && filtered.length > 0 && (
        <Suspense fallback={<p>Loading streets…</p>}>
          <StreetMap rows={filtered} open={open} focus={focus} />
        </Suspense>
      )}
      {mode === 'Scheduled' && isError && <p role="alert">Event listings are temporarily unavailable.</p>}
      {!filtered.length && (
        <section className="rounded-2xl border p-5">
          <p>
            {mode === 'Near me' && !realtimeLocation
              ? 'Turn on location to see nearby places.'
              : mode === 'Live'
                ? 'No reports in the last 90 minutes.'
                : mode === 'Open now'
                  ? 'No matching venues with confirmed opening hours.'
                  : mode === 'Scheduled'
                    ? `No matching events listed for ${night ? 'that night' : 'tonight'}.`
                    : 'No matches for these filters.'}
          </p>
          <button
            className="min-h-11 text-primary"
            onClick={() => {
              setQ('')
              setScene('')
              setMode('For you')
            }}
          >
            Show all venues
          </button>
        </section>
      )}
      {!!choices.length && !compose && (
        <button
          className={primary + ' sticky top-2 z-20 shadow-lg'}
          onClick={() => document.getElementById('night-plan')?.scrollIntoView()}
        >
          Compare {choices.length} · View plan ↑
        </button>
      )}
      {filtered.slice(0, limit).map(({ v, info, shows, match, distance, prediction, hours, nearby }) => (
        <article key={v.id} className="space-y-3 rounded-2xl border border-border bg-card p-4">
          <div className="flex items-start justify-between gap-2">
            <button aria-label={'Open ' + v.name} className="flex-1 text-left" onClick={() => open(v.id)}>
              <span className="block text-lg font-bold leading-tight">
                {v.name} <ArrowUpRight className="inline text-primary" />
              </span>
              <span className="text-xs text-muted-foreground">
                {[
                  v.category,
                  v.neighborhood || city.city,
                  distance != null ? distance.toFixed(1) + ' mi' : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </button>
            {!compose && (
              <button
                className="grid size-11 place-items-center rounded-full border"
                aria-pressed={user ? isFavorite(v.id) : guestSaved.includes(v.id)}
                aria-label={'Save ' + v.name}
                onClick={() => toggleSaved(v.id)}
              >
                <BookmarkSimple
                  size={20}
                  weight={(user ? isFavorite(v.id) : guestSaved.includes(v.id)) ? 'fill' : 'regular'}
                />
              </button>
            )}
          </div>
          {compose ? (
            <button className={primary} onClick={() => handleCreatePulse(v.id)}>
              Post here
            </button>
          ) : (
            <>
              {match && (
                <p className="text-xs font-semibold text-primary">Matches your taste · {scenes[match][0]}</p>
              )}
              <div data-testid={'trust-pin-chips-' + v.id} className="rounded-xl bg-background/70 p-3">
                {info.score != null && (
                  <p className="font-semibold">
                    {'Live · ' + info.label + ' · ' + info.score + '/100'}
                  </p>
                )}
                <p className="text-sm">
                  <Hours hours={hours} planned={planned} />
                </p>
                {nearby > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {nearby} more {nearby === 1 ? 'place' : 'places'} within a 10 min walk
                  </p>
                )}
                {info.score != null && (
                  <p className="text-xs">
                    {info.confidence} confidence · {info.count} reporters · {info.verified} verified ·{' '}
                    {info.minutes}m ago {info.trend}
                  </p>
                )}
                <Door info={info} />
                {info.score == null && (
                  <p className="text-xs text-muted-foreground">
                    {night ? '' : 'No live signal · '}Usually {prediction === 'Off peak' ? 'quieter' : 'busier'} at this hour
                    (estimate)
                  </p>
                )}
              </div>
              {shows.map((e) => (
                <p key={e.id} className="text-sm font-medium">
                  Scheduled · {e.startsAt ? displayTime(e.startsAt) + ' · ' : ''}
                  {e.title}
                </p>
              ))}
              <div className="flex flex-wrap gap-2">
                <button
                  className={chip}
                  aria-pressed={picked.includes(v.id)}
                  disabled={!picked.includes(v.id) && choices.length >= 4}
                  onClick={() =>
                    select(picked.includes(v.id) ? picked.filter((id) => id !== v.id) : [...picked, v.id])
                  }
                >
                  {picked.includes(v.id) ? <Check /> : <Plus />}
                  {picked.includes(v.id) ? 'Added' : 'Compare'}
                </button>
                <a
                  className={chip}
                  href={venueMapsHref({ ...v.location, name: v.name })}
                  target="_blank"
                  rel="noreferrer"
                >
                  <MapPin />
                  Directions
                </a>
                {!night && (
                  <button className={chip} onClick={() => handleCreatePulse(v.id)}>
                    I’m here
                  </button>
                )}
              </div>
            </>
          )}
        </article>
      ))}
      {limit < filtered.length && (
        <button className={chip} onClick={() => setLimit(limit + 15)}>
          Show more ({filtered.length - limit})
        </button>
      )}
      <div className="flex flex-wrap gap-2">
        <Link className={chip} to="/discover">
          Explore more
        </Link>
        <Link className={chip} to="/owner">
          Venue dashboard
        </Link>
      </div>
      <InstallAffordance surface={mapMode ? 'map' : 'tonight'} onInstalled={() => setPushOffered(true)} />
      {user && pushOffered && readViteVapidPublicKey() && !isPushNotifyDismissed() && (
        <PushNotifyAffordance
          userLocation={realtimeLocation}
          onDone={() => {
            clearPushNotifyTrigger()
            setPushOffered(false)
          }}
        />
      )}
    </div>
  )
}
