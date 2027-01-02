import { describe, expect, it } from 'vitest';
import {
  COAST_CITIES,
  COAST_LAUNCH_CITIES_ENV,
  listSelectableCoastCities,
  resolveSelectedCoastCity,
} from '../coast-cities';
import { parseLaunchedCities } from '../geo-launch';

describe('coast index', () => {
  it('defaults to Seattle and lists the 50 largest cities', () => {
    expect(resolveSelectedCoastCity(null).key).toBe('seattle');
    expect(resolveSelectedCoastCity('miami').key).toBe('miami');
    expect(resolveSelectedCoastCity('sf').key).toBe('san-francisco');
    const open = listSelectableCoastCities([]);
    expect(open.map(city => city.key)).toEqual(
      expect.arrayContaining(['seattle', 'portland', 'san-francisco'])
    );
    expect(open.some(city => city.city === 'Los Angeles' || city.city === 'San Diego')).toBe(true);
    expect(COAST_CITIES).toHaveLength(50);
  });

  it('keeps an empty gate as no gate and wires Portland,OR and San Francisco,CA', () => {
    expect(listSelectableCoastCities(parseLaunchedCities(''))).toHaveLength(50);
    expect(listSelectableCoastCities(parseLaunchedCities(undefined))).toHaveLength(50);
    const launched = listSelectableCoastCities(parseLaunchedCities(COAST_LAUNCH_CITIES_ENV));
    expect(launched.map(city => `${city.city},${city.state}`)).toEqual([
      'San Francisco,CA',
      'Seattle,WA',
      'Portland,OR',
    ]);
    expect(
      listSelectableCoastCities(parseLaunchedCities('Seattle,WA')).map(city => city.key)
    ).toEqual(['seattle']);
    expect(parseLaunchedCities('Seattle,WA;Portland,OR;San Francisco,CA')[2]).toMatchObject({
      city: 'San Francisco',
      state: 'CA',
    });
  });
});
