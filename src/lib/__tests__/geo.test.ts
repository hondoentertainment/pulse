import { describe, it, expect } from 'vitest'
import { EARTH_RADIUS_MILES, calculateDistance } from '../geo'
import {
  calculateDistance as pulseEngineCalculateDistance,
  isWithinRadius,
} from '../pulse-engine'
import {
  CHECK_IN_RADIUS_MILES,
  evaluateLocationProof,
} from '../../../api/_lib/location-proof'

describe('geo', () => {
  it('exports EARTH_RADIUS_MILES as 3958.8', () => {
    expect(EARTH_RADIUS_MILES).toBe(3958.8)
  })

  it('re-exports the same calculateDistance reference from pulse-engine', () => {
    expect(pulseEngineCalculateDistance).toBe(calculateDistance)
  })

  it('returns 0 for identical coordinates', () => {
    expect(calculateDistance(47.6145, -122.3205, 47.6145, -122.3205)).toBe(0)
    expect(calculateDistance(0, 0, 0, 0)).toBe(0)
  })

  it('is symmetric for reversed coordinate pairs', () => {
    const forward = calculateDistance(40.7128, -74.006, 47.6145, -122.3205)
    const reverse = calculateDistance(47.6145, -122.3205, 40.7128, -74.006)
    expect(forward).toBeCloseTo(reverse, 12)
  })

  it('computes accurate known city-pair distances', () => {
    // NYC to LA is ~2,445-2,451 miles (great-circle)
    const nycToLa = calculateDistance(40.7128, -74.006, 34.0522, -118.2437)
    expect(nycToLa).toBeCloseTo(2445.6, 0)

    // Seattle to Portland is ~145 miles
    const seattleToPortland = calculateDistance(47.6145, -122.3205, 45.5152, -122.6784)
    expect(seattleToPortland).toBeCloseTo(146.0, 0)
  })

  it('handles antipodal coordinates without returning NaN', () => {
    const halfCircumference = EARTH_RADIUS_MILES * Math.PI

    const equatorAntipodes = calculateDistance(0, 0, 0, 180)
    expect(Number.isFinite(equatorAntipodes)).toBe(true)
    expect(equatorAntipodes).toBeCloseTo(halfCircumference, 6)

    const poles = calculateDistance(90, 0, -90, 0)
    expect(Number.isFinite(poles)).toBe(true)
    expect(poles).toBeCloseTo(halfCircumference, 6)

    const obliqueAntipodes = calculateDistance(37.7749, -122.4194, -37.7749, 57.5806)
    expect(Number.isFinite(obliqueAntipodes)).toBe(true)
    expect(obliqueAntipodes).toBeCloseTo(halfCircumference, 6)
  })

  it('matches the 0.062-mile check-in radius boundary identically on client and API', () => {
    const venue = { lat: 47.6145, lng: -122.3205 }
    // 1 degree of latitude is ~69.09 miles, so 0.062 miles is ~0.0008973 degrees
    const insideLat = venue.lat + 0.00085 // ~0.0587 miles (< 0.062)
    const outsideLat = venue.lat + 0.00095 // ~0.0656 miles (> 0.062)

    const insideDist = calculateDistance(insideLat, venue.lng, venue.lat, venue.lng)
    const outsideDist = calculateDistance(outsideLat, venue.lng, venue.lat, venue.lng)

    expect(CHECK_IN_RADIUS_MILES).toBe(0.062)
    expect(insideDist).toBeLessThanOrEqual(CHECK_IN_RADIUS_MILES)
    expect(outsideDist).toBeGreaterThan(CHECK_IN_RADIUS_MILES)

    expect(isWithinRadius(insideLat, venue.lng, venue.lat, venue.lng, CHECK_IN_RADIUS_MILES)).toBe(true)
    expect(isWithinRadius(outsideLat, venue.lng, venue.lat, venue.lng, CHECK_IN_RADIUS_MILES)).toBe(false)

    const insideProof = evaluateLocationProof({ lat: insideLat, lng: venue.lng }, venue)
    expect(insideProof.locationVerified).toBe(true)
    expect(insideProof.reason).toBe('verified')
    expect(insideProof.distanceMi).toBe(insideDist)

    const outsideProof = evaluateLocationProof({ lat: outsideLat, lng: venue.lng }, venue)
    expect(outsideProof.locationVerified).toBe(false)
    expect(outsideProof.reason).toBe('outside_radius')
    expect(outsideProof.distanceMi).toBe(outsideDist)
  })
})
