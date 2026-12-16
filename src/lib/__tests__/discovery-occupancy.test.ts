import { describe, expect, it } from 'vitest'
import { signal } from '../discovery'
import { mapVenueLiveAggregate } from '../supabase-api'
import type { Venue } from '../types'

describe('discovery occupancy', () => {
  const timestamp = '2026-12-15T12:00:00.000Z'
  const now = Date.parse(timestamp)
  it.each([[null, null], [0, 0], [55, 55]])(
    'maps a fresh crowd measurement of %s to %s even at low confidence',
    (crowd, expected) => {
      const liveSummary = mapVenueLiveAggregate({
        venue_id: 'venue-1',
        report_count: 1,
        wait_time: 8,
        cover_charge: null,
        cover_charge_note: null,
        crowd_level: crowd,
        dress_code: null,
        music_genre: null,
        now_playing: null,
        confidence: { crowdLevel: 'low' },
        last_report_at: timestamp,
        updated_at: timestamp,
      })
      const info = signal({ id: 'venue-1', liveSummary } as Venue, [], now)
      expect(info.wait).toBe(8)
      expect(info.crowd).toBe(expected)
    },
  )
})
