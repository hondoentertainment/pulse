import { beforeEach, describe, expect, it, vi } from 'vitest'
import { formatCrewImHere } from '@/lib/crew-im-here'

const { fromMock, requireUserIdMock } = vi.hoisted(() => ({
  fromMock: vi.fn(),
  requireUserIdMock: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: fromMock,
  },
}))

vi.mock('@/lib/auth/require-auth', () => ({
  requireUserId: requireUserIdMock,
}))

import {
  listCrewImHere,
  listFollowedProfiles,
  listMyCrewsTonight,
} from '@/lib/data/crew-tonight'

describe('crew-tonight data queries', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    requireUserIdMock.mockResolvedValue('viewer-1')
  })

  it('listCrewImHere filters by current LA night_date and joins profiles for real usernames', async () => {
    const now = new Date('2026-10-02T03:30:00.000Z') // 2026-10-01 in America/Los_Angeles
    const checkedInAt = new Date(now.getTime() - 10 * 60 * 1000).toISOString()

    const crewEqNightDate = vi.fn().mockResolvedValue({
      data: [
        {
          owner_id: 'viewer-1',
          venue_id: 'venue-1',
          member_user_ids: ['friend-1', 'friend-2'],
        },
      ],
      error: null,
    })
    const crewEqVenue = vi.fn(() => ({ eq: crewEqNightDate }))
    const crewSelect = vi.fn(() => ({ eq: crewEqVenue }))

    const presenceIsLeftNull = vi.fn().mockResolvedValue({
      data: [
        {
          user_id: 'friend-1',
          venue_id: 'venue-1',
          checked_in_at: checkedInAt,
          left_at: null,
          profiles: { username: 'maya_sea' },
        },
      ],
      error: null,
    })
    const presenceInUsers = vi.fn(() => ({ is: presenceIsLeftNull }))
    const presenceEqVenue = vi.fn(() => ({ in: presenceInUsers }))
    const presenceSelect = vi.fn(() => ({ eq: presenceEqVenue }))

    fromMock.mockImplementation((table: string) => {
      if (table === 'crew_tonight') return { select: crewSelect }
      if (table === 'presence') return { select: presenceSelect }
      throw new Error(`Unexpected table ${table}`)
    })

    const rows = await listCrewImHere('venue-1', now)

    expect(crewEqVenue).toHaveBeenCalledWith('venue_id', 'venue-1')
    expect(crewEqNightDate).toHaveBeenCalledWith('night_date', '2026-10-01')
    expect(presenceSelect).toHaveBeenCalledWith(
      'user_id, venue_id, checked_in_at, left_at, profiles(username)',
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].username).toBe('maya_sea')
    expect(formatCrewImHere(rows)).toBe('maya_sea is here')
  })

  it('listFollowedProfiles resolves real usernames from profiles with fallback', async () => {
    const inMock = vi.fn().mockResolvedValue({
      data: [{ id: '11111111-aaaa-bbbb-cccc-000000000001', username: 'sam_pdx' }],
      error: null,
    })
    fromMock.mockReturnValue({
      select: vi.fn(() => ({ in: inMock })),
    })

    const profiles = await listFollowedProfiles([
      '11111111-aaaa-bbbb-cccc-000000000001',
      '22222222-aaaa-bbbb-cccc-000000000002',
    ])

    expect(profiles).toEqual([
      { id: '11111111-aaaa-bbbb-cccc-000000000001', username: 'sam_pdx' },
      { id: '22222222-aaaa-bbbb-cccc-000000000002', username: '22222222' },
    ])
  })

  it('listMyCrewsTonight aggregates tonight crews, headings, and arrivals with real usernames', async () => {
    const now = new Date('2026-10-02T03:30:00.000Z')
    const recentIso = new Date(now.getTime() - 10 * 60 * 1000).toISOString()

    fromMock.mockImplementation((table: string) => {
      if (table === 'crew_tonight') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              order: vi.fn().mockResolvedValue({
                data: [
                  {
                    id: 'crew-row-1',
                    owner_id: 'viewer-1',
                    venue_id: 'venue-1',
                    member_user_ids: ['friend-1', 'friend-2'],
                    night_date: '2026-10-01',
                    created_at: recentIso,
                  },
                ],
                error: null,
              }),
            })),
          })),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn(() => ({
            in: vi.fn().mockResolvedValue({
              data: [
                { id: 'viewer-1', username: 'alex' },
                { id: 'friend-1', username: 'maya' },
                { id: 'friend-2', username: 'sam' },
              ],
              error: null,
            }),
          })),
        }
      }
      if (table === 'presence') {
        return {
          select: vi.fn(() => ({
            in: vi.fn(() => ({
              in: vi.fn(() => ({
                is: vi.fn().mockResolvedValue({
                  data: [
                    {
                      user_id: 'friend-1',
                      venue_id: 'venue-1',
                      checked_in_at: recentIso,
                      left_at: null,
                    },
                  ],
                  error: null,
                }),
              })),
            })),
          })),
        }
      }
      if (table === 'venue_headings') {
        return {
          select: vi.fn(() => ({
            in: vi.fn(() => ({
              in: vi.fn(() => ({
                is: vi.fn(() => ({
                  order: vi.fn().mockResolvedValue({
                    data: [
                      {
                        user_id: 'friend-2',
                        venue_id: 'venue-1',
                        display_name: 'sam',
                        created_at: recentIso,
                        cancelled_at: null,
                      },
                    ],
                    error: null,
                  }),
                })),
              })),
            })),
          })),
        }
      }
      throw new Error(`Unexpected table ${table}`)
    })

    const crews = await listMyCrewsTonight(now)
    expect(crews).toHaveLength(1)
    expect(crews[0].venueId).toBe('venue-1')
    expect(crews[0].hereNow.map((p) => p.username)).toEqual(['maya'])
    expect(crews[0].activeHeadings.map((h) => h.displayName)).toEqual(['sam'])
    expect(crews[0].members).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'friend-1', username: 'maya', status: 'here' }),
        expect.objectContaining({ id: 'friend-2', username: 'sam', status: 'heading' }),
      ]),
    )
  })
})
