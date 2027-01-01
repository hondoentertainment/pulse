// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PickRow } from '@/lib/discovery'

const mocks = vi.hoisted(() => {
  const tileHandlers = new Map<string, () => void>()
  const markMapInteractive = vi.fn()
  const markersAdded: Array<{ title?: string }> = []
  const layerMock = {
    addTo: vi.fn().mockReturnThis(),
    remove: vi.fn(),
  }
  const mapMock = {
    setView: vi.fn().mockReturnThis(),
    on: vi.fn().mockReturnThis(),
    invalidateSize: vi.fn(),
    remove: vi.fn(),
    getZoom: vi.fn(() => 14),
    getBoundsZoom: vi.fn(() => 16),
    fitBounds: vi.fn(),
    project: vi.fn((latLng: { lat: number; lng: number }) => ({
      x: latLng.lng * 1000,
      y: latLng.lat * 1000,
    })),
  }
  const tileLayerMock = {
    on(event: string, handler: () => void) {
      tileHandlers.set(event, handler)
      return this
    },
    addTo: vi.fn().mockReturnThis(),
  }

  return {
    tileHandlers,
    markMapInteractive,
    markersAdded,
    layerMock,
    mapMock,
    tileLayerMock,
  }
})

vi.mock('@/lib/cold-start', () => ({
  markMapInteractive: mocks.markMapInteractive,
}))

vi.mock('leaflet', () => ({
  default: {
    map: vi.fn(() => mocks.mapMock),
    tileLayer: vi.fn(() => mocks.tileLayerMock),
    layerGroup: vi.fn(() => mocks.layerMock),
    latLng: vi.fn((lat: number, lng: number) => ({ lat, lng })),
    latLngBounds: vi.fn(() => {
      let count = 0
      return {
        extend() {
          count += 1
        },
        isValid() {
          return count > 0
        },
        getCenter() {
          return { lat: 47.614, lng: -122.32 }
        },
      }
    }),
    divIcon: vi.fn((opts: unknown) => opts),
    point: vi.fn((x: number, y: number) => ({ x, y })),
    circle: vi.fn(() => ({ addTo: vi.fn() })),
    marker: vi.fn((_p: unknown, opts: { title?: string }) => {
      mocks.markersAdded.push(opts)
      return {
        bindTooltip: vi.fn().mockReturnThis(),
        on: vi.fn().mockReturnThis(),
        addTo: vi.fn().mockReturnThis(),
      }
    }),
  },
}))

import StreetMap from '../StreetMap'

function makeRow(id: string, name: string, lat: number, lng: number): PickRow {
  return {
    v: {
      id,
      name,
      location: { lat, lng, address: '123 Pike St' },
      pulseScore: 72,
    },
    info: {
      score: 72,
      label: 'Buzzing',
    },
    hours: { state: 'unknown', label: 'Hours not listed' },
    tags: [],
    shows: [],
    match: null,
    distance: null,
    prediction: null,
    nearby: 0,
  } as unknown as PickRow
}

describe('StreetMap', () => {
  beforeEach(() => {
    mocks.tileHandlers.clear()
    mocks.markMapInteractive.mockClear()
    mocks.markersAdded.length = 0
    if (typeof globalThis.ResizeObserver === 'undefined') {
      globalThis.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    }
  })

  it('calls markMapInteractive when canvas and initial markers mount without waiting for tileload', () => {
    render(
      <StreetMap
        rows={[makeRow('v-1', 'Neumos', 47.6145, -122.3205)]}
        open={vi.fn()}
      />,
    )

    expect(mocks.markersAdded).toHaveLength(1)
    expect(mocks.markMapInteractive).toHaveBeenCalledTimes(1)
  })

  it('shows fallback notice after three tile errors and clears it on tileload', () => {
    render(
      <StreetMap
        rows={[makeRow('v-1', 'Neumos', 47.6145, -122.3205)]}
        open={vi.fn()}
      />,
    )

    const onTileError = mocks.tileHandlers.get('tileerror')
    const onTileLoad = mocks.tileHandlers.get('tileload')
    expect(onTileError).toBeDefined()
    expect(onTileLoad).toBeDefined()

    act(() => {
      onTileError?.()
      onTileError?.()
    })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    act(() => {
      onTileError?.()
    })
    expect(screen.getByRole('status')).toHaveTextContent(/Street tiles/i)

    act(() => {
      onTileLoad?.()
    })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    // tileload must not trigger an extra markMapInteractive call
    expect(mocks.markMapInteractive).toHaveBeenCalledTimes(1)
  })
})
