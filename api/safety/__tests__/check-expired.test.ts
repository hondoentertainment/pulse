import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestLike, ResponseLike } from '../../_lib/http'

const mocks = vi.hoisted(() => ({
  loaded: { notify: false, safetyServer: false },
  sendPush: vi.fn(),
  sendSms: vi.fn(),
  getServiceClient: vi.fn(),
}))

vi.mock('../../_lib/notify.js', () => {
  mocks.loaded.notify = true
  return {
    sendPush: (...args: unknown[]) => mocks.sendPush(...args),
    sendSms: (...args: unknown[]) => mocks.sendSms(...args),
  }
})
vi.mock('../../_lib/notify.ts', () => {
  mocks.loaded.notify = true
  return {
    sendPush: (...args: unknown[]) => mocks.sendPush(...args),
    sendSms: (...args: unknown[]) => mocks.sendSms(...args),
  }
})
vi.mock('../../_lib/safety-server.js', async () => {
  mocks.loaded.safetyServer = true
  const actual = await vi.importActual<typeof import('../../_lib/safety-server')>('../../_lib/safety-server')
  return {
    ...actual,
    getServiceClient: (...args: unknown[]) => mocks.getServiceClient(...args),
  }
})
vi.mock('../../_lib/safety-server.ts', async () => {
  mocks.loaded.safetyServer = true
  const actual = await vi.importActual<typeof import('../../_lib/safety-server')>('../../_lib/safety-server')
  return {
    ...actual,
    getServiceClient: (...args: unknown[]) => mocks.getServiceClient(...args),
  }
})

import handler from '../cron/check-expired'

const cronSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../cron/check-expired.ts'),
  'utf8',
)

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

describe('GET /api/safety/cron/check-expired', () => {
  const previous = {
    cron: process.env.CRON_SECRET,
  }

  beforeEach(() => {
    mocks.loaded.notify = false
    mocks.loaded.safetyServer = false
    mocks.sendPush.mockReset()
    mocks.sendSms.mockReset()
    mocks.getServiceClient.mockReset()
  })

  afterEach(() => {
    if (previous.cron === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = previous.cron
  })

  it('uses explicit .js/.ts relative specifiers (Vercel ESM)', () => {
    const withoutComments = cronSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    const relativeSpecifiers = [...withoutComments.matchAll(/from\s+['"](\.[^'"]+)['"]|import\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g)]
      .map((match) => match[1] ?? match[2])
    expect(relativeSpecifiers.length).toBeGreaterThan(0)
    expect(relativeSpecifiers.every((specifier) => specifier.endsWith('.js') || specifier.endsWith('.ts'))).toBe(true)
    expect(relativeSpecifiers.some((specifier) => specifier.includes('notify.js'))).toBe(true)
    expect(relativeSpecifiers.some((specifier) => specifier.includes('safety-server.js'))).toBe(true)
  })

  it('returns 401 without a cron secret and does not crash', async () => {
    process.env.CRON_SECRET = 'test-secret'
    const { res, state } = makeResponse()
    await handler({ method: 'GET' } as RequestLike, res)
    expect(state.status).toBe(401)
    expect(state.body).toEqual({ error: 'unauthorized' })
    expect(mocks.getServiceClient).not.toHaveBeenCalled()
    expect(mocks.sendPush).not.toHaveBeenCalled()
    expect(mocks.sendSms).not.toHaveBeenCalled()
  })

  it('returns a log-only ok when authorized and supabase is unconfigured', async () => {
    process.env.CRON_SECRET = 'test-secret'
    mocks.getServiceClient.mockReturnValue(null)
    const { res, state } = makeResponse()
    await handler({
      method: 'GET',
      headers: { authorization: 'Bearer test-secret' },
    } as RequestLike, res)
    expect(state.status).toBe(200)
    expect(state.body).toEqual({ data: { ok: true, devFallback: true } })
    expect(mocks.sendPush).not.toHaveBeenCalled()
  })

  it('re-verifies contacts_snapshot against emergency_contacts and never dispatches unverified, deleted, or tampered entries', async () => {
    process.env.CRON_SECRET = 'test-secret'
    const ownerA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const ownerB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const verifiedSmsId = '11111111-1111-4111-8111-111111111111'
    const verifiedPushId = '22222222-2222-4222-8222-222222222222'
    const unverifiedId = '33333333-3333-4333-8333-333333333333'
    const deletedId = '44444444-4444-4444-8444-444444444444'
    const otherOwnerId = '55555555-5555-4555-8555-555555555555'

    const expiredSessions = [
      {
        // Tampered session with marker SMS/push targets and zero verified contacts
        id: 'sess-tampered',
        user_id: ownerA,
        kind: 'safe_walk',
        contacts_snapshot: [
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
          {
            id: unverifiedId,
            phone_e164: '+15555550197',
            name: 'Unverified',
            method: 'sms',
          },
          {
            id: deletedId,
            phone_e164: '+15555550196',
            name: 'Deleted',
            method: 'sms',
          },
          {
            id: otherOwnerId,
            phone_e164: '+15555550195',
            name: 'Other Owner Contact',
            method: 'sms',
          },
        ],
        last_location_lat: 47.6,
        last_location_lng: -122.3,
        destination_label: 'Home',
      },
      {
        // Valid session whose snapshot has a spoofed phone number; DB row must win
        id: 'sess-valid',
        user_id: ownerA,
        kind: 'safe_walk',
        contacts_snapshot: [
          {
            id: verifiedSmsId,
            phone_e164: '+15555550199',
            name: 'Spoofed In Snapshot',
            method: 'push',
          },
          {
            id: verifiedPushId,
            phone_e164: '+15555550198',
            name: 'Verified Push',
            method: 'sms',
          },
        ],
        last_location_lat: 47.61,
        last_location_lng: -122.33,
        destination_label: 'Apt',
      },
    ]

    const emergencyContacts = [
      {
        id: verifiedSmsId,
        user_id: ownerA,
        name: 'Real Verified SMS',
        phone_e164: '+12065550101',
        preferred_contact_method: 'sms',
        verified_at: '2026-12-01T00:00:00Z',
      },
      {
        id: verifiedPushId,
        user_id: ownerA,
        name: 'Real Verified Push',
        phone_e164: '+12065550102',
        preferred_contact_method: 'push',
        verified_at: '2026-12-01T00:00:00Z',
      },
      {
        id: unverifiedId,
        user_id: ownerA,
        name: 'Unverified',
        phone_e164: '+15555550197',
        preferred_contact_method: 'sms',
        verified_at: null,
      },
      {
        id: otherOwnerId,
        user_id: ownerB,
        name: 'Other Owner Contact',
        phone_e164: '+15555550195',
        preferred_contact_method: 'sms',
        verified_at: '2026-12-01T00:00:00Z',
      },
    ]

    const updatedSessions: Array<{ id: string; patch: Record<string, unknown> }> = []
    const auditRows: Array<Record<string, unknown>> = []

    mocks.sendSms.mockResolvedValue({ ok: true, provider: 'twilio' })
    mocks.sendPush.mockResolvedValue({ ok: true, provider: 'supabase-realtime' })

    const mockClient = {
      from(table: string) {
        if (table === 'safety_sessions') {
          return {
            select() {
              return {
                lt() {
                  return {
                    eq() {
                      return {
                        limit() {
                          return Promise.resolve({ data: expiredSessions, error: null })
                        },
                      }
                    },
                  }
                },
              }
            },
            update(patch: Record<string, unknown>) {
              return {
                eq(_col: string, id: string) {
                  updatedSessions.push({ id, patch })
                  return Promise.resolve({ error: null })
                },
              }
            },
          }
        }
        if (table === 'emergency_contacts') {
          let filterUserId: string | undefined
          let filterIds: string[] | undefined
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
            not() {
              return Promise.resolve({
                data: emergencyContacts.filter(
                  row =>
                    row.user_id === filterUserId &&
                    (filterIds ?? []).includes(row.id) &&
                    row.verified_at !== null,
                ),
                error: null,
              })
            },
          }
          return query
        }
        if (table === 'safety_audit') {
          return {
            insert(row: Record<string, unknown>) {
              auditRows.push(row)
              return Promise.resolve({ error: null })
            },
          }
        }
        if (table === 'safety_pings' || table === 'contact_verification_codes') {
          return {
            delete() {
              return {
                lt() {
                  return Promise.resolve({ error: null })
                },
              }
            },
          }
        }
        throw new Error(`Unexpected table: ${table}`)
      },
    }

    mocks.getServiceClient.mockReturnValue(mockClient)

    const { res, state } = makeResponse()
    await handler(
      {
        method: 'GET',
        headers: { authorization: 'Bearer test-secret' },
      } as RequestLike,
      res,
    )

    expect(state.status).toBe(200)
    // Only the verified DB contacts from sess-valid are dispatched, using DB values
    expect(mocks.sendSms).toHaveBeenCalledTimes(1)
    expect(mocks.sendSms).toHaveBeenCalledWith(
      expect.objectContaining({ to: '+12065550101' }),
    )
    expect(mocks.sendPush).toHaveBeenCalledTimes(1)
    expect(mocks.sendPush).toHaveBeenCalledWith(
      expect.objectContaining({ userId: verifiedPushId }),
    )
    // Neither marker target was ever dispatched
    for (const call of mocks.sendSms.mock.calls) {
      expect((call[0] as { to: string }).to).not.toBe('+15555550199')
    }
    for (const call of mocks.sendPush.mock.calls) {
      expect((call[0] as { userId: string }).userId).not.toBe('marker-push-target-uid')
    }
    // Both sessions were transitioned to alerted and audited without crashing the batch
    expect(updatedSessions).toHaveLength(2)
    expect(auditRows).toHaveLength(2)
  })
})
