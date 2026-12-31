import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { CaretDown, Check, Crosshair, MagnifyingGlass, MapPin } from '@phosphor-icons/react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  coastCityByKey,
  filterCoastCities,
  findNearestCoastCity,
  partitionPopularCoastCities,
  type CoastCity,
} from '@/lib/coast-cities'
import { Platform } from '@/lib/platform'

type CityOption = Pick<CoastCity, 'key' | 'city'> &
  Partial<Pick<CoastCity, 'state' | 'name' | 'lat' | 'lng' | 'rank'>>

export function CoastCitySwitcher({
  value,
  cities,
  onChange,
}: {
  value: string
  cities: Array<CityOption>
  onChange: (key: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [locating, setLocating] = useState(false)
  const [locationMessage, setLocationMessage] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listboxId = useId()

  const enrichedCities = useMemo(
    () =>
      cities.map((c) => {
        const full = coastCityByKey(c.key)
        return {
          key: c.key,
          city: c.city,
          state: c.state ?? full?.state ?? '',
          name: c.name ?? full?.name ?? c.city,
          lat: c.lat ?? full?.lat ?? Number.NaN,
          lng: c.lng ?? full?.lng ?? Number.NaN,
          rank: c.rank ?? full?.rank ?? Number.MAX_SAFE_INTEGER,
        }
      }),
    [cities],
  )

  const trimmedQuery = query.trim()
  const filteredCities = useMemo(
    () => filterCoastCities(enrichedCities, trimmedQuery),
    [enrichedCities, trimmedQuery],
  )
  const { popular: popularCities, other: otherCities } = useMemo(
    () => partitionPopularCoastCities(enrichedCities, 8),
    [enrichedCities],
  )

  const orderedVisible = useMemo(
    () => (trimmedQuery ? filteredCities : [...popularCities, ...otherCities]),
    [filteredCities, otherCities, popularCities, trimmedQuery],
  )

  useEffect(() => {
    if (!open) return
    setQuery('')
    setLocationMessage(null)
    const selectedIdx = orderedVisible.findIndex((c) => c.key === value)
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0)
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus()
    })
    return () => window.cancelAnimationFrame(frame)
    // Only reset when the popover opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => {
    setActiveIndex(0)
  }, [trimmedQuery])

  if (!cities.length) return null

  const activeCity =
    enrichedCities.find((c) => c.key === value) ??
    coastCityByKey(value) ??
    enrichedCities[0]

  const selectCity = (key: string) => {
    onChange(key)
    setOpen(false)
  }

  const handleUseNearestCity = async () => {
    const supported =
      Platform.isNative() ||
      (typeof navigator !== 'undefined' && 'geolocation' in navigator && Boolean(navigator.geolocation))
    if (!supported) {
      setLocationMessage("Location isn't supported in this browser.")
      return
    }
    setLocating(true)
    setLocationMessage(null)
    try {
      const pos = await Platform.geolocation.getCurrentPosition()
      if (!pos) {
        setLocationMessage("Couldn't detect your location. Search below instead.")
        return
      }
      const nearest = findNearestCoastCity(pos.coords.latitude, pos.coords.longitude, enrichedCities)
      if (nearest) {
        selectCity(nearest.key)
      } else {
        setLocationMessage("Couldn't match a nearby city.")
      }
    } catch {
      setLocationMessage("Couldn't detect your location. Search below instead.")
    } finally {
      setLocating(false)
    }
  }

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((prev) =>
        orderedVisible.length === 0 ? 0 : (prev + 1) % orderedVisible.length,
      )
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((prev) =>
        orderedVisible.length === 0
          ? 0
          : (prev - 1 + orderedVisible.length) % orderedVisible.length,
      )
    } else if (event.key === 'Home') {
      event.preventDefault()
      setActiveIndex(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      setActiveIndex(Math.max(0, orderedVisible.length - 1))
    } else if (event.key === 'Enter' && orderedVisible[activeIndex]) {
      event.preventDefault()
      selectCity(orderedVisible[activeIndex].key)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setOpen(false)
    }
  }

  const renderOption = (city: (typeof enrichedCities)[number], index: number) => {
    const isSelected = city.key === value
    const isActive = index === activeIndex
    return (
      <button
        key={city.key}
        id={`${listboxId}-option-${city.key}`}
        type="button"
        role="option"
        aria-selected={isSelected}
        onMouseEnter={() => setActiveIndex(index)}
        onClick={() => selectCity(city.key)}
        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors ${
          isActive ? 'bg-accent/20 text-foreground' : 'text-foreground hover:bg-secondary/70'
        } ${isSelected ? 'font-semibold' : 'font-normal'}`}
      >
        <span className="min-w-0 truncate">{city.name}</span>
        {isSelected && <Check size={15} className="shrink-0 text-primary" />}
      </button>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-label="Explore city"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-controls={open ? listboxId : undefined}
          data-testid="coast-city-switcher"
          data-city-key={activeCity.key}
          className="inline-flex h-11 max-w-full items-center gap-2 rounded-xl border border-border bg-card px-3 text-base font-semibold text-foreground transition-colors hover:border-primary/40 sm:text-sm"
        >
          <MapPin size={16} weight="fill" className="shrink-0 text-primary" />
          <span className="max-w-[160px] truncate sm:max-w-[200px]">{activeCity.name}</span>
          <CaretDown size={14} className="shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={12}
        style={{ backgroundColor: 'var(--popover, #17171a)' }}
        className="z-50 w-72 max-w-[calc(100vw-24px)] rounded-xl border-border p-2 text-popover-foreground shadow-2xl"
      >
        <div className="space-y-2">
          <div className="relative">
            <MagnifyingGlass
              size={15}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <input
              ref={inputRef}
              type="search"
              role="searchbox"
              aria-label="Search cities"
              aria-controls={listboxId}
              aria-activedescendant={
                orderedVisible[activeIndex]
                  ? `${listboxId}-option-${orderedVisible[activeIndex].key}`
                  : undefined
              }
              placeholder="Search city or state..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              className="h-9 w-full rounded-lg border border-border bg-background pl-8 pr-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
          </div>

          <button
            type="button"
            disabled={locating}
            onClick={handleUseNearestCity}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-border bg-secondary/40 px-2.5 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-secondary disabled:opacity-60"
          >
            <Crosshair size={14} weight="bold" className="text-primary" />
            {locating ? 'Locating nearest city…' : 'Use nearest city'}
          </button>

          {locationMessage && (
            <p className="px-1 text-xs text-muted-foreground" role="status">
              {locationMessage}
            </p>
          )}

          <div
            id={listboxId}
            role="listbox"
            aria-label="Supported cities"
            className="max-h-60 overflow-y-auto space-y-1 pr-0.5"
          >
            {trimmedQuery ? (
              orderedVisible.length > 0 ? (
                orderedVisible.map((city, idx) => renderOption(city, idx))
              ) : (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  No cities matching &ldquo;{trimmedQuery}&rdquo;
                </p>
              )
            ) : (
              <>
                <p className="px-2 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Top cities
                </p>
                {popularCities.map((city, idx) => renderOption(city, idx))}
                {otherCities.length > 0 && (
                  <>
                    <p className="px-2 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      All cities
                    </p>
                    {otherCities.map((city, idx) =>
                      renderOption(city, popularCities.length + idx),
                    )}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
