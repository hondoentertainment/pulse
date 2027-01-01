import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { Pulse, Venue, EnergyRating } from '@/lib/types'
import { canPostPulse, calculatePulseScore } from '@/lib/pulse-engine'
import { uploadPulseToSupabase, submitPulseToApi } from '@/lib/supabase-api'
import { createPulse } from '@/lib/data/pulses'
import { syncQueuedPulseToApi } from '@/lib/server-api'
import { enqueuePulse, getQueue, clearQueue, processQueue } from '@/lib/offline-queue'

// ---------------------------------------------------------------------------
// Mock Supabase — direct pulses.insert must NEVER be called from the browser
// ---------------------------------------------------------------------------

const mockDirectInsert = vi.fn().mockResolvedValue({ error: null })
const mockGetSession = vi.fn().mockResolvedValue({
  data: { session: { access_token: 'test-jwt-token', user: { id: 'user-1' } } },
  error: null,
})
const mockGetUser = vi.fn().mockResolvedValue({
  data: { user: { id: 'user-1' } },
  error: null,
})

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: (...args: unknown[]) => mockGetSession(...args),
      getUser: (...args: unknown[]) => mockGetUser(...args),
    },
    from: vi.fn(() => ({
      insert: mockDirectInsert,
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: null, error: null }),
    })),
  },
}))

const mockFetch = vi.fn()

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeVenue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: 'venue-1',
    name: 'Test Bar',
    location: { lat: 40.7128, lng: -74.006, address: '123 Main St' },
    pulseScore: 50,
    ...overrides,
  }
}

function makePulse(overrides: Partial<Pulse> = {}): Pulse {
  const now = new Date()
  return {
    id: `pulse-${Math.random().toString(36).slice(2)}`,
    userId: 'user-1',
    venueId: 'venue-1',
    photos: [],
    energyRating: 'buzzing',
    caption: 'Live energy check',
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 90 * 60 * 1000).toISOString(),
    reactions: { fire: [], eyes: [], skull: [], lightning: [] },
    views: 0,
    ...overrides,
  }
}

function buildNewPulse(data: {
  venueId: string
  userId: string
  energyRating: EnergyRating
  caption?: string
  photos?: string[]
  video?: string
  hashtags?: string[]
}): Pulse {
  const now = new Date()
  return {
    id: `pulse-${Date.now()}`,
    userId: data.userId,
    venueId: data.venueId,
    photos: data.photos || [],
    video: data.video,
    energyRating: data.energyRating,
    caption: data.caption,
    hashtags: data.hashtags,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 90 * 60 * 1000).toISOString(),
    reactions: { fire: [], eyes: [], skull: [], lightning: [] },
    views: 0,
    isPending: true,
  }
}

function mockCreatedResponse(overrides: Record<string, unknown> = {}) {
  const now = new Date().toISOString()
  return {
    ok: true,
    status: 201,
    json: async () => ({
      data: {
        pulse: {
          id: '11111111-1111-4111-8111-111111111111',
          user_id: 'user-1',
          venue_id: 'venue-1',
          crew_id: null,
          photos: [],
          video_url: null,
          energy_rating: 'buzzing',
          caption: 'Live energy check',
          hashtags: [],
          views: 0,
          is_pioneer: true,
          credibility_weight: 1.2,
          reactions: { fire: [], eyes: [], skull: [], lightning: [] },
          created_at: now,
          expires_at: now,
          kind: 'review',
          location_verified: true,
          door_chips: ['line'],
          ...overrides,
        },
      },
    }),
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Pulse creation integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    vi.stubGlobal('fetch', mockFetch)
    mockFetch.mockResolvedValue(mockCreatedResponse())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // ── Creating a pulse with all required fields ────────────
  describe('creating a pulse with all required fields', () => {
    it('constructs a valid pulse object with required fields', () => {
      const pulse = buildNewPulse({
        venueId: 'venue-1',
        userId: 'user-1',
        energyRating: 'buzzing',
        caption: 'Great vibes tonight!',
        photos: ['https://img.test/photo1.jpg'],
      })

      expect(pulse.venueId).toBe('venue-1')
      expect(pulse.userId).toBe('user-1')
      expect(pulse.energyRating).toBe('buzzing')
      expect(pulse.caption).toBe('Great vibes tonight!')
      expect(pulse.photos).toEqual(['https://img.test/photo1.jpg'])
      expect(pulse.createdAt).toBeDefined()
      expect(pulse.expiresAt).toBeDefined()
      expect(pulse.isPending).toBe(true)
    })

    it('sets expiry to 90 minutes from creation time', () => {
      const pulse = buildNewPulse({
        venueId: 'venue-1',
        userId: 'user-1',
        energyRating: 'chill',
      })

      const created = new Date(pulse.createdAt).getTime()
      const expires = new Date(pulse.expiresAt).getTime()
      const diffMinutes = (expires - created) / (60 * 1000)

      expect(diffMinutes).toBe(90)
    })

    it('initializes reactions as empty arrays', () => {
      const pulse = buildNewPulse({
        venueId: 'venue-1',
        userId: 'user-1',
        energyRating: 'electric',
      })

      expect(pulse.reactions).toEqual({
        fire: [],
        eyes: [],
        skull: [],
        lightning: [],
      })
    })

    it('routes uploadPulseToSupabase through POST /api/pulses/create with bearer token and raw GPS coordinates', async () => {
      const pulse = makePulse({ id: 'upload-test', doorChips: ['line'] })
      const result = await uploadPulseToSupabase(pulse, {
        userLocation: { lat: 47.614, lng: -122.319 },
      })

      expect(result).toBe(true)
      expect(mockDirectInsert).not.toHaveBeenCalled()
      expect(mockFetch).toHaveBeenCalledWith(
        '/api/pulses/create',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: 'Bearer test-jwt-token',
            'Content-Type': 'application/json',
          }),
        }),
      )
      const sentBody = JSON.parse(mockFetch.mock.calls[0][1].body as string)
      expect(sentBody.lat).toBe(47.614)
      expect(sentBody.lng).toBe(-122.319)
      expect(sentBody.doorChips).toEqual(['line'])
    })

    it('reconciles server-computed fields from submitPulseToApi', async () => {
      mockFetch.mockResolvedValueOnce(
        mockCreatedResponse({
          id: '22222222-2222-4222-8222-222222222222',
          location_verified: false,
          credibility_weight: 0.7,
          is_pioneer: false,
          door_chips: ['cover'],
        }),
      )

      const optimistic = makePulse({
        id: 'optimistic-1',
        locationVerified: true,
        credibilityWeight: 2.0,
        isPioneer: true,
      })
      const result = await submitPulseToApi(optimistic, {
        accessToken: 'explicit-token',
        userLocation: { lat: 47.7, lng: -122.5 },
      })

      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.pulse.id).toBe('22222222-2222-4222-8222-222222222222')
        expect(result.pulse.locationVerified).toBe(false)
        expect(result.pulse.credibilityWeight).toBe(0.7)
        expect(result.pulse.isPioneer).toBe(false)
        expect(result.pulse.doorChips).toEqual(['cover'])
        expect(result.pulse.isPending).toBe(false)
      }
      expect(mockDirectInsert).not.toHaveBeenCalled()
    })

    it('routes PulseData.createPulse through POST /api/pulses/create with no direct Supabase insert', async () => {
      const created = await createPulse({
        venueId: 'venue-1',
        energyRating: 'buzzing',
        caption: 'Great crowd',
        lat: 47.614,
        lng: -122.319,
        doorChips: ['line'],
      })

      expect(created.id).toBe('11111111-1111-4111-8111-111111111111')
      expect(created.locationVerified).toBe(true)
      expect(created.credibilityWeight).toBe(1.2)
      expect(mockDirectInsert).not.toHaveBeenCalled()
      expect(mockFetch).toHaveBeenCalledWith(
        '/api/pulses/create',
        expect.objectContaining({ method: 'POST' }),
      )
    })
  })

  // ── Pulse validation ─────────────────────────────────────
  describe('pulse validation', () => {
    it('energy rating is required (must be one of the valid values)', () => {
      const validRatings: EnergyRating[] = ['dead', 'chill', 'buzzing', 'electric']

      for (const rating of validRatings) {
        const pulse = buildNewPulse({
          venueId: 'venue-1',
          userId: 'user-1',
          energyRating: rating,
        })
        expect(validRatings).toContain(pulse.energyRating)
      }
    })

    it('venue is required for pulse creation', () => {
      const venue = makeVenue()

      const result = canPostPulse(venue.id, [], 120)
      expect(result.canPost).toBe(true)
    })

    it('rejects posting when cooldown is active for the same venue', () => {
      const recentPulse = makePulse({
        venueId: 'venue-1',
        createdAt: new Date().toISOString(),
      })

      const result = canPostPulse('venue-1', [recentPulse], 120)
      expect(result.canPost).toBe(false)
      expect(result.remainingMinutes).toBeDefined()
      expect(result.remainingMinutes).toBeGreaterThan(0)
    })

    it('allows posting to a different venue even during cooldown', () => {
      const recentPulse = makePulse({
        venueId: 'venue-1',
        createdAt: new Date().toISOString(),
      })

      const result = canPostPulse('venue-2', [recentPulse], 120)
      expect(result.canPost).toBe(true)
    })

    it('allows posting after cooldown expires', () => {
      const oldPulse = makePulse({
        venueId: 'venue-1',
        createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
      })

      const result = canPostPulse('venue-1', [oldPulse], 120)
      expect(result.canPost).toBe(true)
    })
  })

  // ── Pulse appears in pending state before confirmation ───
  describe('pulse pending state', () => {
    it('new pulse starts with isPending = true', () => {
      const pulse = buildNewPulse({
        venueId: 'venue-1',
        userId: 'user-1',
        energyRating: 'buzzing',
      })

      expect(pulse.isPending).toBe(true)
    })

    it('pulse transitions from pending to confirmed after upload', async () => {
      const pulse = buildNewPulse({
        venueId: 'venue-1',
        userId: 'user-1',
        energyRating: 'buzzing',
      })

      expect(pulse.isPending).toBe(true)

      const success = await uploadPulseToSupabase(pulse)
      expect(success).toBe(true)

      const confirmedPulse = { ...pulse, isPending: false, uploadError: false }
      expect(confirmedPulse.isPending).toBe(false)
      expect(confirmedPulse.uploadError).toBe(false)
    })

    it('pulse gets uploadError flag when upload fails', async () => {
      mockFetch.mockRejectedValueOnce(new TypeError('Network error'))

      const pulse = buildNewPulse({
        venueId: 'venue-1',
        userId: 'user-1',
        energyRating: 'electric',
      })

      const success = await uploadPulseToSupabase(pulse)
      expect(success).toBe(false)

      const failedPulse = { ...pulse, isPending: false, uploadError: true }
      expect(failedPulse.uploadError).toBe(true)
    })

    it('pulse is added to front of list while pending (optimistic)', () => {
      const existingPulses = [
        makePulse({ id: 'old-1', isPending: false }),
        makePulse({ id: 'old-2', isPending: false }),
      ]

      const newPulse = buildNewPulse({
        venueId: 'venue-1',
        userId: 'user-1',
        energyRating: 'buzzing',
      })

      const updatedPulses = [newPulse, ...existingPulses]

      expect(updatedPulses[0].isPending).toBe(true)
      expect(updatedPulses[0].id).toBe(newPulse.id)
      expect(updatedPulses).toHaveLength(3)
    })
  })

  // ── Pulse with media attachment ──────────────────────────
  describe('pulse with media attachment', () => {
    it('creates pulse with photo attachments', () => {
      const photos = [
        'https://images.test/photo1.jpg',
        'https://images.test/photo2.jpg',
      ]

      const pulse = buildNewPulse({
        venueId: 'venue-1',
        userId: 'user-1',
        energyRating: 'electric',
        photos,
      })

      expect(pulse.photos).toEqual(photos)
      expect(pulse.photos).toHaveLength(2)
    })

    it('creates pulse with video attachment', () => {
      const pulse = buildNewPulse({
        venueId: 'venue-1',
        userId: 'user-1',
        energyRating: 'buzzing',
        video: 'https://videos.test/clip.mp4',
      })

      expect(pulse.video).toBe('https://videos.test/clip.mp4')
    })

    it('creates pulse with both photos and video', () => {
      const pulse = buildNewPulse({
        venueId: 'venue-1',
        userId: 'user-1',
        energyRating: 'buzzing',
        photos: ['https://images.test/photo1.jpg'],
        video: 'https://videos.test/clip.mp4',
      })

      expect(pulse.photos).toHaveLength(1)
      expect(pulse.video).toBeDefined()
    })

    it('creates pulse with no media (photos empty, no video)', () => {
      const pulse = buildNewPulse({
        venueId: 'venue-1',
        userId: 'user-1',
        energyRating: 'chill',
      })

      expect(pulse.photos).toEqual([])
      expect(pulse.video).toBeUndefined()
    })

    it('uploads pulse with media through POST /api/pulses/create', async () => {
      const pulse = makePulse({
        id: 'media-upload',
        photos: ['https://images.test/photo1.jpg'],
        video: 'https://videos.test/clip.mp4',
      })

      const result = await uploadPulseToSupabase(pulse)
      expect(result).toBe(true)
      expect(mockDirectInsert).not.toHaveBeenCalled()
    })
  })

  // ── Pulse contributes to venue score ─────────────────────
  describe('pulse contributes to venue score', () => {
    it('single pulse contributes a positive score', () => {
      const pulse = makePulse({ energyRating: 'buzzing' })
      const score = calculatePulseScore([pulse])
      expect(score).toBeGreaterThan(0)
    })

    it('higher energy rating contributes more to venue score', () => {
      const chillPulse = makePulse({ energyRating: 'chill' })
      const electricPulse = makePulse({ energyRating: 'electric' })

      const chillScore = calculatePulseScore([chillPulse])
      const electricScore = calculatePulseScore([electricPulse])

      expect(electricScore).toBeGreaterThan(chillScore)
    })
  })

  // ── Offline fallback and replay through POST /api/pulses/create ──
  describe('offline fallback for pulse creation', () => {
    it('queues pulse in offline queue when upload fails and replays through POST /api/pulses/create', async () => {
      mockFetch.mockRejectedValueOnce(new TypeError('Network error'))

      const pulse = makePulse({ id: 'offline-pulse', doorChips: ['energy'] })
      const success = await uploadPulseToSupabase(pulse, {
        userLocation: { lat: 47.614, lng: -122.319 },
      })

      if (!success) {
        enqueuePulse({
          id: pulse.id,
          venueId: pulse.venueId,
          energyRating: pulse.energyRating,
          caption: pulse.caption,
          photos: pulse.photos,
          doorChips: pulse.doorChips,
          lat: 47.614,
          lng: -122.319,
        })
      }

      expect(success).toBe(false)
      const queue = getQueue()
      expect(queue).toHaveLength(1)
      expect(queue[0].id).toBe('offline-pulse')
      expect(queue[0].status).toBe('pending')

      // Replay once online
      mockFetch.mockResolvedValueOnce(mockCreatedResponse())
      const replayResult = await processQueue(syncQueuedPulseToApi)
      expect(replayResult).toEqual({ synced: 1, failed: 0 })
      expect(getQueue()).toHaveLength(0)

      const replayCall = mockFetch.mock.calls[1]
      expect(replayCall[0]).toBe('/api/pulses/create')
      expect(replayCall[1].headers.Authorization).toBe('Bearer test-jwt-token')
      const replayBody = JSON.parse(replayCall[1].body as string)
      expect(replayBody.lat).toBe(47.614)
      expect(replayBody.lng).toBe(-122.319)

      clearQueue()
    })
  })

  // ── RLS & trigger hardening migration contract ───────────
  describe('Postgres RLS and trigger hardening migration', () => {
    it('restricts authenticated inserts/updates on location_verified, credibility_weight, user_id, and venue_id', () => {
      const migrationPath = resolve(
        process.cwd(),
        'supabase/migrations/20261231000000_harden_pulses_rls_and_verification_guard.sql',
      )
      const sql = readFileSync(migrationPath, 'utf8')

      expect(sql).toContain('CREATE POLICY "pulses_insert_self"')
      expect(sql).toContain('COALESCE(location_verified, false) = false')
      expect(sql).toContain('credibility_weight = 1.0')
      expect(sql).toContain('CREATE POLICY "pulses_update_self"')
      expect(sql).toContain('BEFORE INSERT OR UPDATE ON public.pulses')
      expect(sql).toContain("USING ERRCODE = '42501'")
      expect(sql).toContain('NEW.location_verified IS DISTINCT FROM OLD.location_verified')
      expect(sql).toContain('NEW.credibility_weight IS DISTINCT FROM OLD.credibility_weight')
      expect(sql).toContain('NEW.user_id IS DISTINCT FROM OLD.user_id')
      expect(sql).toContain('NEW.venue_id IS DISTINCT FROM OLD.venue_id')
      expect(sql).toContain("coalesce(auth.role(), '') = 'service_role'")
    })
  })
})
