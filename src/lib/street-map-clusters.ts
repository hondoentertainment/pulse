import type { PickRow } from '@/lib/discovery'

export interface ProjectedPoint {
  x: number
  y: number
}

export interface StreetMapCluster {
  rows: PickRow[]
  minLat: number
  maxLat: number
  minLng: number
  maxLng: number
  centerLat: number
  centerLng: number
}

export const DEFAULT_CLUSTER_CELL_SIZE = 44

/**
 * Linear-time O(N) spatial grid clustering keyed by projected pixel cells.
 * Keeps zoom >= 18 and focused shared-link venues unclustered.
 */
export function clusterStreetMapRows(
  rows: readonly PickRow[],
  zoom: number,
  project: (lat: number, lng: number, zoom: number) => ProjectedPoint,
  options?: { focus?: string | null; cellSize?: number },
): StreetMapCluster[] {
  const focus = options?.focus ?? null
  const cellSize = options?.cellSize ?? DEFAULT_CLUSTER_CELL_SIZE
  const clusters: StreetMapCluster[] = []
  const grid = new Map<string, StreetMapCluster>()

  for (const row of rows) {
    const { lat, lng } = row.v.location
    if (zoom >= 18 || row.v.id === focus) {
      clusters.push({
        rows: [row],
        minLat: lat,
        maxLat: lat,
        minLng: lng,
        maxLng: lng,
        centerLat: lat,
        centerLng: lng,
      })
      continue
    }

    const px = project(lat, lng, zoom)
    const cx = Math.floor(px.x / cellSize)
    const cy = Math.floor(px.y / cellSize)
    const key = `${cx}:${cy}`
    const existing = grid.get(key)

    if (existing) {
      existing.rows.push(row)
      if (lat < existing.minLat) existing.minLat = lat
      if (lat > existing.maxLat) existing.maxLat = lat
      if (lng < existing.minLng) existing.minLng = lng
      if (lng > existing.maxLng) existing.maxLng = lng
      existing.centerLat = (existing.minLat + existing.maxLat) / 2
      existing.centerLng = (existing.minLng + existing.maxLng) / 2
    } else {
      const created: StreetMapCluster = {
        rows: [row],
        minLat: lat,
        maxLat: lat,
        minLng: lng,
        maxLng: lng,
        centerLat: lat,
        centerLng: lng,
      }
      grid.set(key, created)
      clusters.push(created)
    }
  }

  return clusters
}
