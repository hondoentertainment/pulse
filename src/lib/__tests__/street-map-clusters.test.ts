import { describe, expect, it } from 'vitest'
import type { PickRow } from '@/lib/discovery'
import { clusterStreetMapRows } from '../street-map-clusters'

function makeRow(id: string, lat: number, lng: number, score: number | null = null): PickRow {
  return {
    v: {
      id,
      name: `Venue ${id}`,
      location: { lat, lng, address: '123 Pike St' },
      pulseScore: score ?? 0,
    },
    info: {
      score,
      label: score !== null ? 'Buzzing' : 'Unknown',
    } as PickRow['info'],
    hours: { state: 'unknown', label: 'Hours not listed' } as PickRow['hours'],
    tags: [],
    shows: [],
    match: null,
    distance: null,
    prediction: null,
    nearby: 0,
  } as unknown as PickRow
}

describe('clusterStreetMapRows', () => {
  const linearProject = (lat: number, lng: number) => ({
    x: lng * 1000,
    y: lat * 1000,
  })

  it('groups nearby venues falling into the same projected pixel cell in O(N)', () => {
    const rows = [
      makeRow('v1', 47.614, -122.310, 80),
      makeRow('v2', 47.6141, -122.3101, 40),
      makeRow('v3', 47.650, -122.350, null),
    ]

    const clusters = clusterStreetMapRows(rows, 14, linearProject, { cellSize: 44 })
    expect(clusters).toHaveLength(2)
    expect(clusters[0].rows.map((r) => r.v.id)).toEqual(['v1', 'v2'])
    expect(clusters[0].centerLat).toBeCloseTo((47.614 + 47.6141) / 2, 6)
    expect(clusters[0].centerLng).toBeCloseTo((-122.310 + -122.3101) / 2, 6)
    expect(clusters[1].rows.map((r) => r.v.id)).toEqual(['v3'])
  })

  it('keeps focused shared-link venues unclustered even when sharing a cell', () => {
    const rows = [
      makeRow('v1', 47.614, -122.310),
      makeRow('focused', 47.61401, -122.31001),
      makeRow('v2', 47.61402, -122.31002),
    ]

    const clusters = clusterStreetMapRows(rows, 14, linearProject, {
      focus: 'focused',
      cellSize: 44,
    })
    expect(clusters).toHaveLength(2)
    const focusedCluster = clusters.find((c) => c.rows.some((r) => r.v.id === 'focused'))
    expect(focusedCluster?.rows).toHaveLength(1)
    const groupedCluster = clusters.find((c) => c.rows.length === 2)
    expect(groupedCluster?.rows.map((r) => r.v.id)).toEqual(['v1', 'v2'])
  })

  it('leaves all venues unclustered at zoom >= 18', () => {
    const rows = [
      makeRow('v1', 47.614, -122.320),
      makeRow('v2', 47.61401, -122.32001),
    ]

    const clusters = clusterStreetMapRows(rows, 18, linearProject, { cellSize: 44 })
    expect(clusters).toHaveLength(2)
    expect(clusters.every((c) => c.rows.length === 1)).toBe(true)
  })

  it('clusters 600 venues in a single linear pass', () => {
    let projectCalls = 0
    const rows = Array.from({ length: 600 }, (_, i) =>
      makeRow(`osm-${i}`, 47.55 + (i % 30) * 0.005, -122.38 + Math.floor(i / 30) * 0.005),
    )

    const clusters = clusterStreetMapRows(rows, 12, (lat, lng) => {
      projectCalls += 1
      return { x: lng * 1000, y: lat * 1000 }
    })

    expect(projectCalls).toBe(600)
    expect(clusters.reduce((sum, c) => sum + c.rows.length, 0)).toBe(600)
    expect(clusters.length).toBeLessThan(600)
  })
})
