import { coastCityByKey, type CoastCity } from '@/lib/coast-cities';

export function CoastCitySwitcher({
  value,
  cities,
  onChange,
}: {
  value: string;
  cities: Array<Pick<CoastCity, 'key' | 'city'>>;
  onChange: (key: string) => void;
}) {
  if (!cities.length) return null;
  return (
    <select
      aria-label="Explore city"
      data-testid="coast-city-switcher"
      value={value}
      onChange={e => onChange(e.target.value)}
      className="h-11 max-w-full rounded-xl border border-border bg-card px-3 text-base font-semibold text-foreground sm:text-sm"
    >
      {[...cities]
        .sort((a, b) => a.city.localeCompare(b.city))
        .map(c => (
          <option key={c.key} value={c.key}>
            {coastCityByKey(c.key)?.name ?? c.city}
          </option>
        ))}
    </select>
  );
}
