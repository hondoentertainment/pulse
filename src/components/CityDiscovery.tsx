import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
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
import { isOpenNow } from '@/lib/open-now'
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
  'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-sm font-bold text-primary-foreground'
const modes = ['For you', 'Live', 'Scheduled', 'Saved', 'Open now', 'Near me', 'Buzzing', 'Electric'] as const

async function copy(value: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast.success('Copied to clipboard')
  } catch {
    window.prompt('Copy this plan', value)
  }
}

function Door({ info }: { info: PickRow['info'] }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span>{info.wait == null ? 'Wait unknown' : info.wait + ' min wait'}</span>
      <span>
        {info.cover == null ? 'Cover unknown' : info.cover === 0 ? 'No cover' : '$' + info.cover + ' cover'}
      </span>
      {info.crowd != null && <span>{info.crowd}% full</span>}
      {info.doorAge != null && <span>Door update {info.doorAge}m ago</span>}
    </div>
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
  const [mode, setMode] = useState<(typeof modes)[number]>('For you')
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
  const rows = useMemo(
    () =>
      rankCity(
        visibleVenues,
        moderatedPulses,
        events,
        now,
        city.timeZone,
        {
          ...taste,
          favoriteCategories: taste.favoriteCategories.length
            ? taste.favoriteCategories
            : (currentUser?.favoriteCategories ?? []),
        },
        saved,
        realtimeLocation,
      ),
    [visibleVenues, moderatedPulses, events, now, city.timeZone, taste, currentUser, saved, realtimeLocation],
  )
  const filtered = useMemo(() => {
    const results = rows.filter(({ v, tags, shows, info, distance }) => {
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
      switch (mode) {
        case 'Live':
          return info.score != null
        case 'Scheduled':
          return shows.length > 0
        case 'Saved':
          return saved.includes(v.id)
        case 'Open now':
          return isOpenNow(v, now, city.timeZone)
        case 'Near me':
          return distance != null && distance < 10
        case 'Electric':
        case 'Buzzing':
          return info.label === mode
        default:
          return true
      }
    })
    if (!compose && mode === 'Near me') results.sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0))
    if (focus) results.sort((a, b) => Number(b.v.id === focus) - Number(a.v.id === focus))
    return results
  }, [q, scene, mode, rows, city.timeZone, now, saved, focus, compose])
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
  function select(ids: string[]) {
    const next = new URLSearchParams(params)
    next.delete('poll')
    if (ids.length) {
      next.set('picks', ids.join(','))
      next.set('city', city.key)
    } else next.delete('picks')
    setParams(next, { replace: true })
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
            {compose ? 'Post a pulse' : mapMode ? 'Map' : 'Tonight'}
          </h1>
        </div>
        <div className="min-w-0 text-right">
          <CoastCitySwitcher
            value={city.key}
            cities={coastCities}
            onChange={(key) => {
              setParams(compose ? { post: '1' } : {})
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
            {live.length ? <strong>{live.length} with live reports</strong> : 'No live ratings yet'}
            <br />
            <span className="text-xs text-muted-foreground">
              {catalogReady ? `${rows.length} listings · ${city.city}` : `Loading listings · ${city.city}`}
            </span>
          </p>
          <button
            className={primary}
            onClick={() =>
              choices.length
                ? document.getElementById('night-plan')?.scrollIntoView()
                : select(filtered.slice(0, 3).map((r) => r.v.id))
            }
            disabled={!filtered.length && !choices.length}
          >
            <Sparkle />
            {choices.length ? 'View plan' : 'Plan my night'}
          </button>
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
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  {['Stop', 'Energy', 'Wait', 'Cover'].map((t) => (
                    <th className="pr-3 text-xs text-muted-foreground" key={t}>
                      {t}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {choices.map(({ v, info }, i) => (
                  <tr key={v.id} className="border-b border-border">
                    <td className="py-2 pr-3">
                      <button className="text-left font-semibold" onClick={() => open(v.id)}>
                        {i + 1}. {v.name}
                      </button>
                      <br />
                      <button
                        className="min-h-9 text-xs text-primary"
                        onClick={() => select(picked.filter((id) => id !== v.id))}
                      >
                        Remove
                      </button>
                    </td>
                    <td className="pr-3">{info.label}</td>
                    <td className="pr-3">{info.wait == null ? '—' : info.wait + 'm'}</td>
                    <td>{info.cover == null ? '—' : '$' + info.cover}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            Suggested stops · Check hours before heading out. A dash means no current report.
          </p>
          <div className="flex flex-wrap gap-2">
            <button className={chip} onClick={() => copy(location.href)}>
              Copy plan link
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
            {modes.map((m) => (
              <button key={m} className={chip} aria-pressed={m === mode} onClick={() => setMode(m)}>
                {m}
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
                    ? 'No matching events listed for tonight.'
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
      {filtered.slice(0, limit).map(({ v, info, shows, match, distance, prediction }) => (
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
                <p className="font-semibold">
                  {info.score == null
                    ? 'No live signal'
                    : 'Live · ' + info.label + ' · ' + info.score + '/100'}
                </p>
                {info.score != null && (
                  <p className="text-xs">
                    {info.confidence} confidence · {info.count} reporters · {info.verified} verified ·{' '}
                    {info.minutes}m ago {info.trend}
                  </p>
                )}
                <Door info={info} />
              </div>
              {shows.map((e) => (
                <p key={e.id} className="text-sm font-medium">
                  Scheduled · {e.startsAt ? displayTime(e.startsAt) + ' · ' : ''}
                  {e.title}
                </p>
              ))}
              <p className="text-xs text-muted-foreground">
                Typical · {prediction} · Time and venue type only, not a live report
              </p>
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
                <button className={chip} onClick={() => handleCreatePulse(v.id)}>
                  I’m here
                </button>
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
