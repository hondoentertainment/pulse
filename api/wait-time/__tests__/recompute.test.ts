import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import handler from '../recompute'

const recomputeSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../recompute.ts'),
  'utf8',
)

function makeResponse() {
  const state: { status: number; body: unknown; ended: boolean } = {
    status: 0,
    body: undefined,
    ended: false,
  }
  const res = {
    status(code: number) {
      state.status = code
      return res
    },
    setHeader() {},
    json(payload: unknown) {
      state.body = payload
    },
    end() {
      state.ended = true
    },
  }
  return { res, state }
}

describe('GET /api/wait-time/recompute', () => {
  const previous = {
    cron: process.env.CRON_SECRET,
    supabaseUrl: process.env.SUPABASE_URL,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
    serviceKey: process.env.SUPABASE_SERVICE_KEY,
  }
  const fetchSpy = vi.fn()

  beforeEach(() => {
    fetchSpy.mockReset()
    vi.stubGlobal('fetch', fetchSpy)
    process.env.SUPABASE_URL = 'http://127.0.0.1:59999'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key'
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    if (previous.cron === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = previous.cron
    if (previous.supabaseUrl === undefined) delete process.env.SUPABASE_URL
    else process.env.SUPABASE_URL = previous.supabaseUrl
    if (previous.serviceRoleKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previous.serviceRoleKey
    if (previous.serviceKey === undefined) delete process.env.SUPABASE_SERVICE_KEY
    else process.env.SUPABASE_SERVICE_KEY = previous.serviceKey
  })

  it('uses explicit .js/.ts relative specifiers (Vercel ESM)', () => {
    const withoutComments = recomputeSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    const relativeSpecifiers = [...withoutComments.matchAll(/from\s+['"](\.[^'"]+)['"]|import\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g)]
      .map((match) => match[1] ?? match[2])
    expect(relativeSpecifiers.length).toBeGreaterThan(0)
    expect(relativeSpecifiers.every((specifier) => specifier.endsWith('.js') || specifier.endsWith('.ts'))).toBe(true)
    expect(relativeSpecifiers.some((specifier) => specifier.includes('cron-auth.js'))).toBe(true)
  })

  it('handles OPTIONS preflight with 200 and rejects non-GET with 405', async () => {
    delete process.env.CRON_SECRET

    const opt = makeResponse()
    await handler({ method: 'OPTIONS' }, opt.res)
    expect(opt.state.status).toBe(200)
    expect(opt.state.ended).toBe(true)
    expect(fetchSpy).not.toHaveBeenCalled()

    const post = makeResponse()
    await handler({ method: 'POST' }, post.res)
    expect(post.state.status).toBe(405)
    expect(post.state.body).toEqual({ error: 'Method not allowed' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('returns 401 and executes zero Supabase requests when CRON_SECRET is unset', async () => {
    delete process.env.CRON_SECRET
    const { res, state } = makeResponse()
    await handler({ method: 'GET' }, res)
    expect(state.status).toBe(401)
    expect(state.body).toEqual({ error: 'Unauthorized' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('returns 401 when CRON_SECRET is empty or whitespace-only', async () => {
    process.env.CRON_SECRET = '   '
    const { res, state } = makeResponse()
    await handler({ method: 'GET', headers: { authorization: 'Bearer    ' } }, res)
    expect(state.status).toBe(401)
    expect(state.body).toEqual({ error: 'Unauthorized' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('rejects ?secret= query parameter authentication with 401', async () => {
    process.env.CRON_SECRET = 'test-secret'
    const { res, state } = makeResponse()
    await handler({ method: 'GET', query: { secret: 'test-secret' } }, res)
    expect(state.status).toBe(401)
    expect(state.body).toEqual({ error: 'Unauthorized' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('rejects wrong Bearer token with 401', async () => {
    process.env.CRON_SECRET = 'test-secret'
    const { res, state } = makeResponse()
    await handler({
      method: 'GET',
      headers: { authorization: 'Bearer wrong-secret' },
    }, res)
    expect(state.status).toBe(401)
    expect(state.body).toEqual({ error: 'Unauthorized' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('returns 200 when authorized with Authorization: Bearer <CRON_SECRET>', async () => {
    process.env.CRON_SECRET = 'test-secret'
    fetchSpy.mockResolvedValue({ ok: true, json: async () => [] })
    const { res, state } = makeResponse()
    await handler({
      method: 'GET',
      headers: { authorization: 'Bearer test-secret' },
    }, res)
    expect(state.status).toBe(200)
    expect(state.body).toEqual({ ok: true, updated: 0 })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('returns 200 when authorized with x-cron-secret header', async () => {
    process.env.CRON_SECRET = 'test-secret'
    fetchSpy.mockResolvedValue({ ok: true, json: async () => [] })
    const { res, state } = makeResponse()
    await handler({
      method: 'GET',
      headers: { 'x-cron-secret': 'test-secret' },
    }, res)
    expect(state.status).toBe(200)
    expect(state.body).toEqual({ ok: true, updated: 0 })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })
})
