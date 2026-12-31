/**
 * Soft near-venue proof used by POST /api/pulses/create.
 * GPS-denied posts stay allowed and unverified.
 */

import { calculateDistance } from '../../src/lib/geo.js'

export const CHECK_IN_RADIUS_MILES = 0.062

export type LocationProofReason = 'verified' | 'outside_radius' | 'location_unavailable'

export interface LocationProof {
  locationVerified: boolean
  distanceMi?: number
  reason: LocationProofReason
}

export function evaluateLocationProof(
  userLocation: { lat: number; lng: number } | null | undefined,
  venueLocation: { lat: number; lng: number } | null | undefined,
  radiusMiles: number = CHECK_IN_RADIUS_MILES,
): LocationProof {
  if (!userLocation || !venueLocation) {
    return { locationVerified: false, reason: 'location_unavailable' }
  }
  const distanceMi = calculateDistance(
    userLocation.lat,
    userLocation.lng,
    venueLocation.lat,
    venueLocation.lng,
  )
  if (distanceMi <= radiusMiles) {
    return { locationVerified: true, distanceMi, reason: 'verified' }
  }
  return { locationVerified: false, distanceMi, reason: 'outside_radius' }
}

export function resolvePostedLocationVerified(input: {
  clientVerified?: boolean
  userLocation?: { lat: number; lng: number } | null
  venueLocation?: { lat: number; lng: number } | null
}): LocationProof {
  if (!input.userLocation) {
    return { locationVerified: false, reason: 'location_unavailable' }
  }
  const proof = evaluateLocationProof(input.userLocation, input.venueLocation)
  if (input.clientVerified === true && proof.reason !== 'verified') {
    return { ...proof, locationVerified: false }
  }
  return proof
}
