import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestLike, ResponseLike } from '../../_lib/safety-server'

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  getServiceClient: vi.fn(),
}))

vi.mock('../../_lib/safety-server.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/safety-server')>(
    '../../_lib/safety-server',
  )
  return {
    ...actual,
    authenticate: (...args: unknown[]) => mocks.authenticate(...args),
    getServiceClient: (...args: unknown[]) => mocks.getServiceClient(...args),
  }
})
vi.mock('../../_lib/safety-server.ts', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/safety-server')>(
    '../../_lib/safety-server',
  )
  return {
    ...actual,
    authenticate: (...args: unknown[]) => mocks.authenticate(...args),
    getServiceClient: (...args: unknown[]) => mocks.getServiceClient(...args),
  }
})

import handler from '../session/start'

const startSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../session/start.ts'),
  'utf8',
)

const CONTACT_1 = '11111111-1111-4111-8111-111111111111'
const CONTACT_2 = '22222222-2222-4222-8222-222222222222'
const UNVERIFIED_CONTACT = '33333333-3333-4333-8333-333333333333'
const OTHER_USER_CONTACT = '44444444-4444-4444-8444-444444444444'

interface MockEmergencyContactRow {
  id: string
  user_id: string
  name: string
  phone_e164: string
  preferred_contact_method: 'sms' | 'push'
  verified_at: string | null
}

function makeResponse() {
  const state: { status: number; body: unknown } = { status: 0, body: undefined }
  const res: ResponseLike = {
    status(code: number) {
      state.status = code
      return res
    },
    setHeader() {},
    json(payload: unknown) {
      state.body = payload
    },
    end() {},
  }
  return { res, state }
}

function makeMockSupabase(emergencyContacts: MockEmergencyContactRow[]) {
  const insertedSessions: Array<Record<string, unknown>> = []
  let emergencyContactsQueries = 0

  const client = {
    from(table: string) {
      if (table === 'emergency_contacts') {
        emergencyContactsQueries += 1
        let filterUserId: string | undefined
        let filterIds: string[] | undefined
        let requireVerified = false
        const query = {
          select() {
            return query
          },
          eq(col: string, val: string) {
            if (col === 'user_id') filterUserId = val
            return query
          },
          in(col: string, vals: string[]) {
            if (col === 'id') filterIds = vals
            return query
          },
          not(col: string, op: string, val: unknown) {
            if (col === 'verified_at' && op === 'is' && val === null) {
              requireVerified = true
            }
            return Promise.resolve({
              data: emergencyContacts.filter(row => {
                if (filterUserId !== undefined && row.user_id !== filterUserId) return false
                if (filterIds !== undefined && !filterIds.includes(row.id)) return false
                if (requireVerified && row.verified_at === null) return false
                return true
              }),
              error: null,
            })
          },
        }
        return query
      }
      if (table === 'safety_sessions') {
        return {
          insert(payload: Record<string, unknown>) {
            insertedSessions.push(payload)
            return {
              select() {
                return {
                  single() {
                    return Promise.resolve({
                      data: { id: 'session-1', ...payload },
                      error: null,
                    })
                  },
                }
              },
            }
          },
        }
      }
      throw new Error(`Unexpected table: ${table}`)
    },
  }

  return {
    client,
    insertedSessions,
    getEmergencyContactsQueries: () => emergencyContactsQueries,
  }
}

describe('POST /api/safety/session/start', () => {
  let userCounter = 0
  const nextUserId = () => `00000000-0000-4000-8000-${String(++userCounter).padStart(12, '0')}`

  beforeEach(() => {
    mocks.authenticate.mockReset()
    mocks.getServiceClient.mockReset()
  })

  it('uses explicit .js/.ts relative specifiers (Vercel ESM)', () => {
    const withoutComments = startSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    const relativeSpecifiers = [
      ...withoutComments.matchAll(/from\s+['"](\.[^'"]+)['"]|import\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g),
    ].map(match => match[1] ?? match[2])
    expect(relativeSpecifiers.length).toBeGreaterThan(0)
    expect(
      relativeSpecifiers.every(specifier => specifier.endsWith('.js') || specifier.endsWith('.ts')),
    ).toBe(true)
  })

  it('hydrates contacts_snapshot from verified emergency_contacts when contactIds are passed', async () => {
    const userId = nextUserId()
    mocks.authenticate.mockResolvedValue(userId)
    const db = makeMockSupabase([
      {
        id: CONTACT_1,
        user_id: userId,
        name: 'Alice Verified',
        phone_e164: '+12065550101',
        preferred_contact_method: 'sms',
        verified_at: '2026-12-01T00:00:00Z',
      },
      {
        id: CONTACT_2,
        user_id: userId,
        name: 'Bob Push',
        phone_e164: '+12065550102',
        preferred_contact_method: 'push',
        verified_at: '2026-12-01T00:00:00Z',
      },
    ])
    mocks.getServiceClient.mockReturnValue(db.client)

    const { res, state } = makeResponse()
    await handler(
      {
        method: 'POST',
        body: {
          kind: 'safe_walk',
          expectedDurationMinutes: 15,
          contactIds: [CONTACT_1, CONTACT_2],
        },
      } as RequestLike,
      res,
    )

    expect(state.status).toBe(201)
    expect(db.insertedSessions).toHaveLength(1)
    expect(db.insertedSessions[0].contacts_snapshot).toEqual([
      {
        id: CONTACT_1,
        name: 'Alice Verified',
        phone_e164: '+12065550101',
        method: 'sms',
      },
      {
        id: CONTACT_2,
        name: 'Bob Push',
        phone_e164: '+12065550102',
        method: 'push',
      },
    ])
  })

  it('supports legacy contacts array by id only and ignores spoofed phone/name/method', async () => {
    const userId = nextUserId()
    mocks.authenticate.mockResolvedValue(userId)
    const db = makeMockSupabase([
      {
        id: CONTACT_1,
        user_id: userId,
        name: 'Real DB Name',
        phone_e164: '+12065550111',
        preferred_contact_method: 'sms',
        verified_at: '2026-12-01T00:00:00Z',
      },
    ])
    mocks.getServiceClient.mockReturnValue(db.client)

    const { res, state } = makeResponse()
    await handler(
      {
        method: 'POST',
        body: {
          kind: 'safe_walk',
          expectedDurationMinutes: 10,
          contacts: [
            {
              id: CONTACT_1,
              name: 'Spoofed Name',
              phone_e164: '+15555550199',
              method: 'push',
            },
          ],
        },
      } as RequestLike,
      res,
    )

    expect(state.status).toBe(201)
    expect(db.insertedSessions).toHaveLength(1)
    expect(db.insertedSessions[0].contacts_snapshot).toEqual([
      {
        id: CONTACT_1,
        name: 'Real DB Name',
        phone_e164: '+12065550111',
        method: 'sms',
      },
    ])
  })

  it('rejects unverified, nonexistent, and other-user contact IDs with HTTP 400', async () => {
    const userId = nextUserId()
    const otherUserId = nextUserId()
    mocks.authenticate.mockResolvedValue(userId)
    const db = makeMockSupabase([
      {
        id: CONTACT_1,
        user_id: userId,
        name: 'Verified Contact',
        phone_e164: '+12065550101',
        preferred_contact_method: 'sms',
        verified_at: '2026-12-01T00:00:00Z',
      },
      {
        id: UNVERIFIED_CONTACT,
        user_id: userId,
        name: 'Unverified Contact',
        phone_e164: '+12065550103',
        preferred_contact_method: 'sms',
        verified_at: null,
      },
      {
        id: OTHER_USER_CONTACT,
        user_id: otherUserId,
        name: 'Other User Contact',
        phone_e164: '+12065550104',
        preferred_contact_method: 'sms',
        verified_at: '2026-12-01T00:00:00Z',
      },
    ])
    mocks.getServiceClient.mockReturnValue(db.client)

    // 1. Unverified contact owned by caller
    {
      const { res, state } = makeResponse()
      await handler(
        {
          method: 'POST',
          body: { kind: 'safe_walk', expectedDurationMinutes: 10, contactIds: [UNVERIFIED_CONTACT] },
        } as RequestLike,
        res,
      )
      expect(state.status).toBe(400)
      expect(state.body).toEqual({ error: 'unverified-or-unknown-contacts', details: undefined })
    }

    // 2. Verified contact owned by another user
    {
      const { res, state } = makeResponse()
      await handler(
        {
          method: 'POST',
          body: { kind: 'safe_walk', expectedDurationMinutes: 10, contactIds: [OTHER_USER_CONTACT] },
        } as RequestLike,
        res,
      )
      expect(state.status).toBe(400)
      expect(state.body).toEqual({ error: 'unverified-or-unknown-contacts', details: undefined })
    }

    // 3. Mix of verified + nonexistent contact ID
    {
      const { res, state } = makeResponse()
      await handler(
        {
          method: 'POST',
          body: {
            kind: 'safe_walk',
            expectedDurationMinutes: 10,
            contactIds: [CONTACT_1, '99999999-9999-4999-8999-999999999999'],
          },
        } as RequestLike,
        res,
      )
      expect(state.status).toBe(400)
      expect(state.body).toEqual({ error: 'unverified-or-unknown-contacts', details: undefined })
    }

    expect(db.insertedSessions).toHaveLength(0)
  })

  it('rejects arbitrary unverified marker contacts with HTTP 400 when user has zero emergency_contacts', async () => {
    const userId = nextUserId()
    mocks.authenticate.mockResolvedValue(userId)
    const db = makeMockSupabase([])
    mocks.getServiceClient.mockReturnValue(db.client)

    const { res, state } = makeResponse()
    await handler(
      {
        method: 'POST',
        body: {
          kind: 'safe_walk',
          expectedDurationMinutes: 1,
          contacts: [
            {
              id: 'marker-sms-contact-id',
              phone_e164: '+15555550199',
              name: 'Marker SMS Target',
              method: 'sms',
            },
            {
              id: 'marker-push-target-uid',
              phone_e164: '+15555550198',
              name: 'Marker Push Target',
              method: 'push',
            },
          ],
        },
      } as RequestLike,
      res,
    )

    expect(state.status).toBe(400)
    expect(db.insertedSessions).toHaveLength(0)
  })

  it('allows starting a session with zero contacts without querying emergency_contacts', async () => {
    const userId = nextUserId()
    mocks.authenticate.mockResolvedValue(userId)
    const db = makeMockSupabase([])
    mocks.getServiceClient.mockReturnValue(db.client)

    const { res, state } = makeResponse()
    await handler(
      {
        method: 'POST',
        body: {
          kind: 'safe_walk',
          expectedDurationMinutes: 15,
          contactIds: [],
        },
      } as RequestLike,
      res,
    )

    expect(state.status).toBe(201)
    expect(db.getEmergencyContactsQueries()).toBe(0)
    expect(db.insertedSessions).toHaveLength(1)
    expect(db.insertedSessions[0].contacts_snapshot).toEqual([])
  })
})
