import { beforeEach, describe, expect, it, vi } from 'vitest'

const rangeMock = vi.fn()
const orderMock = vi.fn()
const isMock = vi.fn()
const eqMock = vi.fn()
const selectMock = vi.fn()
const fromMock = vi.fn()

vi.mock('../supabase', () => ({
  hasSupabaseConfig: true,
  supabase: {
    from: (...args: unknown[]) => fromMock(...args),
  },
}))

vi.mock('../data/venue-claims', () => ({
  overlayClaimVerified: <T>(venues: T[]) => Promise.resolve(venues),
}))

import { fetchVenuesForCity } from '../supabase-api'

function makeDbRow(index: number) {
  return {
    id: `f55a2bdc-0000-5000-8000-${String(index).padStart(12, '0')}`,
    name: `Venue ${index}`,
    location_lat: 40.75 + index * 0.0001,
    location_lng: -73.99,
    location_address: `${100 + index} 10th Avenue, New York, NY`,
    city: 'New York',
    state: 'NY',
    category: 'Bar',
    pulse_score: 0,
    score_velocity: 0,
    seeded: true,
    inventory_source: 'osm' as const,
    hours: { friday: '5:00 PM - 2:00 AM' },
    venue_live_aggregates: null,
  }
}

describe('fetchVenuesForCity', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    const chain = {
      select: selectMock,
      eq: eqMock,
      is: isMock,
      order: orderMock,
      range: rangeMock,
    }
    fromMock.mockReturnValue(chain)
    selectMock.mockReturnValue(chain)
    eqMock.mockReturnValue(chain)
    isMock.mockReturnValue(chain)
    orderMock.mockReturnValue(chain)
  })

  it('paginates high-cap markets (500+ venues) without truncation and preserves hours and addresses', async () => {
    const allRows = Array.from({ length: 505 }, (_, i) => makeDbRow(i + 1))
    rangeMock.mockImplementation(async (from: number, to: number) => ({
      data: allRows.slice(from, to + 1),
      error: null,
    }))

    const venues = await fetchVenuesForCity('New York', 'NY')

    expect(venues).not.toBeNull()
    expect(venues).toHaveLength(505)
    expect(rangeMock).toHaveBeenCalledTimes(2)
    expect(rangeMock).toHaveBeenNthCalledWith(1, 0, 499)
    expect(rangeMock).toHaveBeenNthCalledWith(2, 500, 999)
    expect(venues?.[0].location.address).toBe('101 10th Avenue, New York, NY')
    expect(venues?.[0].hours).toEqual({ friday: '5:00 PM - 2:00 AM' })
    expect(venues?.[504].location.address).toBe('605 10th Avenue, New York, NY')
  })

  it('stops after a single page when a market has fewer than 500 venues', async () => {
    const rows = Array.from({ length: 180 }, (_, i) => makeDbRow(i + 1))
    rangeMock.mockResolvedValueOnce({ data: rows, error: null })

    const venues = await fetchVenuesForCity('El Paso', 'TX')

    expect(venues).toHaveLength(180)
    expect(rangeMock).toHaveBeenCalledTimes(1)
    expect(rangeMock).toHaveBeenCalledWith(0, 499)
  })

  it('returns null when Supabase returns an error', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    rangeMock.mockResolvedValueOnce({ data: null, error: { message: 'boom' } })

    const venues = await fetchVenuesForCity('New York', 'NY')

    expect(venues).toBeNull()
    errSpy.mockRestore()
  })
})
