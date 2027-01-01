/**
 * Zero-dependency geolocation math shared by the web client and serverless API.
 */

export const EARTH_RADIUS_MILES = 3958.8

/**
 * Compute great-circle distance in miles between two WGS-84 coordinates
 * using the Haversine formula with [0, 1] clamping for antipodal safety.
 */
export function calculateDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const phi1 = (lat1 * Math.PI) / 180
  const phi2 = (lat2 * Math.PI) / 180
  const deltaPhi = ((lat2 - lat1) * Math.PI) / 180
  const deltaLambda = ((lon2 - lon1) * Math.PI) / 180

  const sinHalfLat = Math.sin(deltaPhi / 2)
  const sinHalfLon = Math.sin(deltaLambda / 2)
  const a =
    sinHalfLat * sinHalfLat +
    Math.cos(phi1) * Math.cos(phi2) * sinHalfLon * sinHalfLon
  const clampedA = Math.min(1, Math.max(0, a))
  const c = 2 * Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA))

  return EARTH_RADIUS_MILES * c
}
