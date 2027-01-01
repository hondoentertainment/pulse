import { describe, expect, it } from 'vitest'
import type { Venue } from '../types'
import {
  catalogQualityLine,
  filterTonightCatalog,
  hasValidCatalogCoords,
  inventoryLabel,
  isObviouslyBadPin,
  isSoftDuplicateOfCurated,
  reportCatalogQuality,
} from '../catalog-quality'
import { US_CITIES } from '../us-cities'

function makeVenue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: 'v1',
    name: 'Neumos',
    location: { lat: 47.6145, lng: -122.3205, address: 'Pike' },
    pulseScore: 0,
    inventorySource: 'curated-seed',
    seeded: true,
    neighborhood: 'Capitol Hill',
    ...overrides,
  }
}

describe('catalog quality', () => {
  it('hides bad pins and OSM duplicates of Launch 33', () => {
    const curated = makeVenue()
    const osmDup = makeVenue({
      id: 'osm-neumos',
      inventorySource: 'osm',
      seeded: false,
      location: { lat: 47.6146, lng: -122.3206, address: 'Pike' },
    })
    const bad = makeVenue({
      id: 'bad',
      name: 'Bar',
      location: { lat: 0, lng: 0, address: '' },
    })
    expect(isObviouslyBadPin(bad)).toBe(true)
    expect(isSoftDuplicateOfCurated(osmDup, [curated])).toBe(true)
    expect(filterTonightCatalog([curated, osmDup, bad])).toEqual([curated])
    expect(inventoryLabel(curated)).toBe('Launch 33')
    expect(inventoryLabel(osmDup)).toBe('All Seattle')
    expect(catalogQualityLine(curated)).toBe('Capitol Hill · Launch 33')
    expect(catalogQualityLine(osmDup)).toBe('Capitol Hill · All Seattle')
    expect(reportCatalogQuality([curated, osmDup, bad]).hiddenOsmDupes).toBe(1)
  })

  it('keeps national city coordinates rankable', () => {
    const deadRabbit = makeVenue({
      id: 'f55a2bdc-1caa-5f4f-90ee-45bad60b5d37',
      name: 'Dead Rabbit',
      city: 'New York',
      state: 'NY',
      location: { lat: 40.7031, lng: -74.0129, address: '30 Water St, New York, NY' },
    })
    expect(isObviouslyBadPin(deadRabbit)).toBe(false)
    expect(filterTonightCatalog([deadRabbit])).toEqual([deadRabbit])
  })

  it('hides chain restaurants and museums while keeping nightlife names', () => {
    const applebees = makeVenue({
      id: 'chain',
      name: "Applebee's",
      category: 'Restaurant',
      city: 'Bakersfield',
      location: { lat: 35.34, lng: -119.1, address: 'Bakersfield, CA' },
    })
    const museum = makeVenue({
      id: 'museum',
      name: 'Kern County Museum',
      category: 'Museum',
      city: 'Bakersfield',
      location: { lat: 35.37, lng: -119.02, address: 'Bakersfield, CA' },
    })
    const saloon = makeVenue({
      id: 'saloon',
      name: 'Buckhorn Saloon and Museum',
      category: 'Pub',
      city: 'San Antonio',
      location: { lat: 29.42, lng: -98.49, address: 'San Antonio, TX' },
    })
    expect(filterTonightCatalog([applebees, museum, saloon]).map((venue) => venue.id)).toEqual(['saloon'])
  })

  it('hides plain restaurants while keeping nightlife names tagged Restaurant', () => {
    const diner = makeVenue({
      id: 'diner',
      name: 'Black Bear Diner',
      category: 'Restaurant',
      city: 'Bakersfield',
      location: { lat: 35.37, lng: -119.05, address: '4102 California Avenue, Bakersfield, CA' },
    })
    const oysterPub = makeVenue({
      id: 'oyster',
      name: 'B-17 Bombers Oyster Pub',
      category: 'Restaurant',
      city: 'El Paso',
      location: { lat: 31.76, lng: -106.49, address: '201 South El Paso Street, El Paso, TX' },
    })
    expect(filterTonightCatalog([diner, oysterPub]).map((venue) => venue.id)).toEqual(['oyster'])
  })

  it('keeps hand-picked Launch rooms tagged Restaurant', () => {
    const westward = makeVenue({
      id: 'venue-88',
      name: 'Westward',
      category: 'Restaurant',
      city: 'Seattle',
      neighborhood: 'Fremont',
      location: { lat: 47.6478, lng: -122.3476, address: '2501 N Northlake Way, Seattle, WA' },
    })
    expect(isObviouslyBadPin(westward)).toBe(false)
    expect(filterTonightCatalog([westward]).map((venue) => venue.id)).toEqual(['venue-88'])
  })

  it('dedupes nearby national rows that share a nightlife name', () => {
    const first = makeVenue({
      id: 'dionysus-1',
      name: 'Dionysus Brewing',
      category: 'Pub',
      city: 'Bakersfield',
      inventorySource: 'curated-seed',
      seeded: true,
      location: { lat: 35.315985, lng: -119.071828, address: '6201 Schirra Court, Bakersfield, CA' },
    })
    const second = makeVenue({
      id: 'dionysus-2',
      name: 'Dionysus Brewing Co.',
      category: 'Brewery',
      city: 'Bakersfield',
      inventorySource: 'curated-seed',
      seeded: true,
      location: { lat: 35.316148, lng: -119.071643, address: '6201 Schirra Ct Ste 13, Bakersfield, CA' },
    })
    expect(filterTonightCatalog([first, second]).map((venue) => venue.id)).toEqual(['dionysus-1'])
  })

  it('hides dance schools and fitness studios while keeping nightlife dance halls', () => {
    const school = makeVenue({
      id: 'dance-school',
      name: 'Arthur Murray Dance Center',
      category: 'Nightclub',
      city: 'Virginia Beach',
      location: { lat: 36.84, lng: -76.1, address: '3707 Virginia Beach Boulevard, Virginia Beach, VA' },
    })
    const fitness = makeVenue({
      id: 'fitness',
      name: "Studio Rio's Twisted Fitness",
      category: 'Nightclub',
      city: 'Virginia Beach',
      location: { lat: 36.839, lng: -76.1, address: '3707 Virginia Beach Boulevard, Virginia Beach, VA' },
    })
    const disco = makeVenue({
      id: 'disco',
      name: 'La Tuna Disco Country',
      category: 'Nightclub',
      city: 'El Paso',
      location: { lat: 31.76, lng: -106.48, address: '201 South El Paso Street, El Paso, TX' },
    })
    const wineBar = makeVenue({
      id: 'wine',
      name: 'Vinya Yoga and Wine Bar',
      category: 'Bar',
      city: 'San Diego',
      location: { lat: 32.75, lng: -117.13, address: 'San Diego, CA' },
    })
    expect(filterTonightCatalog([school, fitness, disco, wineBar]).map((venue) => venue.id)).toEqual(['disco', 'wine'])
  })

  it('hides remaining dance schools while keeping dance halls and music studios', () => {
    const leftovers = [
      makeVenue({
        id: 'dance-with-me',
        name: 'Dance With Me',
        category: 'Nightclub',
        city: 'Fort Worth',
        location: { lat: 32.75, lng: -97.33, address: 'Fort Worth, TX' },
      }),
      makeVenue({
        id: 'ballet',
        name: "Children's Ballet Theater",
        category: 'Nightclub',
        city: 'Memphis',
        location: { lat: 35.13, lng: -90.01, address: 'Memphis, TN' },
      }),
      makeVenue({
        id: 'flamenco',
        name: 'National Institute of Flamenco & Conservatory of Flamenco Arts',
        category: 'Nightclub',
        city: 'Albuquerque',
        location: { lat: 35.08, lng: -106.65, address: 'Albuquerque, NM' },
      }),
    ]
    const keepers = [
      makeVenue({
        id: 'dancehall',
        name: 'Cowboys Dancehall Dallas',
        category: 'Nightclub',
        city: 'Dallas',
        location: { lat: 32.78, lng: -96.8, address: 'Dallas, TX' },
      }),
      makeVenue({
        id: 'emporium',
        name: 'Stampede Mesquite Grill & Dance Emporium',
        category: 'Nightclub',
        city: 'Denver',
        location: { lat: 39.74, lng: -104.99, address: 'Denver, CO' },
      }),
      makeVenue({
        id: 'studios',
        name: 'Mississippi Studios',
        category: 'Nightclub',
        city: 'Portland',
        location: { lat: 45.55, lng: -122.675, address: 'Portland, OR' },
      }),
      makeVenue({
        id: 'play-dance',
        name: 'Play Dance Bar',
        category: 'Nightclub',
        city: 'Nashville',
        location: { lat: 36.16, lng: -86.78, address: 'Nashville, TN' },
      }),
    ]
    expect(filterTonightCatalog([...leftovers, ...keepers]).map((venue) => venue.id)).toEqual([
      'dancehall',
      'emporium',
      'studios',
      'play-dance',
    ])
  })

  it('rejects Canadian coordinates in Detroit and Mexican coordinates in El Paso and San Diego', () => {
    // Windsor, Ontario (across the Detroit River)
    expect(hasValidCatalogCoords({ city: 'Detroit', location: { lat: 42.315, lng: -83.038, address: '' } })).toBe(false)
    expect(hasValidCatalogCoords({ city: 'Detroit', location: { lat: 42.323872, lng: -83.011607, address: '' } })).toBe(false)
    // Downtown Detroit, Michigan
    expect(hasValidCatalogCoords({ city: 'Detroit', location: { lat: 42.3314, lng: -83.0458, address: '' } })).toBe(true)

    // Ciudad Juarez, Mexico (south of the Rio Grande)
    expect(hasValidCatalogCoords({ city: 'El Paso', location: { lat: 31.74, lng: -106.48, address: '' } })).toBe(false)
    expect(hasValidCatalogCoords({ city: 'El Paso', location: { lat: 31.648071, lng: -106.412413, address: '' } })).toBe(false)
    // Domestic El Paso, Texas
    expect(hasValidCatalogCoords({ city: 'El Paso', location: { lat: 31.7586, lng: -106.4864, address: '' } })).toBe(true)
    expect(hasValidCatalogCoords({ city: 'El Paso', location: { lat: 31.683979, lng: -106.319878, address: '' } })).toBe(true)

    // Tijuana, Mexico (south of the California border)
    expect(hasValidCatalogCoords({ city: 'San Diego', location: { lat: 32.52, lng: -117.03, address: '' } })).toBe(false)
    // Domestic San Diego, California
    expect(hasValidCatalogCoords({ city: 'San Diego', location: { lat: 32.715, lng: -117.161, address: '' } })).toBe(true)
  })

  it('enforces per-city coordinate bounds for all 50 US_CITIES markets', () => {
    for (const city of US_CITIES) {
      expect(hasValidCatalogCoords({ city: city.city, location: { lat: city.lat, lng: city.lng, address: '' } })).toBe(true)
      // Far out-of-market coordinate (+5 degrees lat/lng) must be rejected
      expect(hasValidCatalogCoords({ city: city.city, location: { lat: city.lat + 5, lng: city.lng + 5, address: '' } })).toBe(false)
    }
  })
})
