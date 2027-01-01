import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { verifyPlatformRole, verifySupabaseJwt } from '../auth'
import { sanitizeAuditPayload, writePartnerAuditLog } from '../audit-log'

describe('verifySupabaseJwt & verifyPlatformRole (unified RBAC)', () => {
  beforeEach(() => {
    process.env.SUPABASE_URL = 'https://supa.test'
    process.env.SUPABASE_ANON_KEY = 'anon-key'
    process.env.SUPABASE_ADMIN_EMAILS = 'legacy-admin@example.com'
  })

  afterEach(() => {
    delete (globalThis as { fetch?: unknown }).fetch
    delete process.env.SUPABASE_ADMIN_EMAILS
  })

  it('retires SUPABASE_ADMIN_EMAILS and does not grant admin privileges by email', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        id: '11111111-1111-4111-8111-111111111111',
        email: 'legacy-admin@example.com',
        role: 'authenticated',
        app_metadata: { role: 'user' },
      }),
    })) as unknown as typeof fetch

    const req = { headers: { authorization: 'Bearer valid.jwt.token' } }
    const res = await verifySupabaseJwt(req)
    expect(res.ok).toBe(true)
    expect(res.user?.isAdmin).toBe(false)
    expect(res.user?.isModerator).toBe(false)

    const roleCheck = await verifyPlatformRole(req, ['admin'])
    expect(roleCheck.ok).toBe(false)
    if (!roleCheck.ok) {
      expect(roleCheck.status).toBe(403)
    }
  })

  it('grants admin and moderator roles strictly from verified app_metadata.role', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        id: '22222222-2222-4222-8222-222222222222',
        email: 'mod@example.com',
        role: 'authenticated',
        app_metadata: { role: 'moderator' },
      }),
    })) as unknown as typeof fetch

    const req = { headers: { authorization: 'Bearer valid.jwt.token' } }
    const adminOnly = await verifyPlatformRole(req, ['admin'])
    expect(adminOnly.ok).toBe(false)
    if (!adminOnly.ok) expect(adminOnly.status).toBe(403)

    const modAllowed = await verifyPlatformRole(req, ['admin', 'moderator'])
    expect(modAllowed.ok).toBe(true)
    if (modAllowed.ok) {
      expect(modAllowed.role).toBe('moderator')
      expect(modAllowed.user.isModerator).toBe(true)
      expect(modAllowed.user.isAdmin).toBe(false)
    }
  })
})

describe('writePartnerAuditLog & sanitizeAuditPayload', () => {
  it('strips secrets, tokens, card fields, and reporter PII', () => {
    const cleaned = sanitizeAuditPayload({
      status: 'dismissed',
      key: 'pk_secret_123',
      qr_code_secret: 'hmac_secret',
      transfer_token: 'tok_abc',
      reporter_id: 'user-reporter-9',
      work_email: 'owner@club.com',
      card_number: '4242',
      nested: { token: 'secret', ok: true },
    })

    expect(cleaned).toEqual({
      status: 'dismissed',
      nested: { ok: true },
    })
  })

  it('inserts a sanitized row into partner_audit_log', async () => {
    const inserted: Record<string, unknown>[] = []
    const stubClient = {
      from(table: string) {
        expect(table).toBe('partner_audit_log')
        return {
          insert: async (row: Record<string, unknown>) => {
            inserted.push(row)
            return { error: null }
          },
        }
      },
    }

    const result = await writePartnerAuditLog(
      {
        actorId: '33333333-3333-4333-8333-333333333333',
        actorRole: 'admin',
        action: 'api_key.generate',
        targetType: 'api_key',
        targetId: 'key-1',
        afterState: { id: 'key-1', key: 'pk_live_should_be_stripped', tier: 'business' },
      },
      stubClient as never,
    )

    expect(result.ok).toBe(true)
    expect(inserted).toHaveLength(1)
    expect(inserted[0]).toMatchObject({
      actor_id: '33333333-3333-4333-8333-333333333333',
      actor_role: 'admin',
      action: 'api_key.generate',
      target_type: 'api_key',
      target_id: 'key-1',
      after_state: { id: 'key-1', tier: 'business' },
    })
    expect(JSON.stringify(inserted[0])).not.toContain('pk_live_should_be_stripped')
  })
})
