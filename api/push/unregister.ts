/**
 * POST /api/push/unregister
 * Remove a push token for the authenticated user.
 * Body: { token: string }
 */
import { extractBearer, verifySupabaseJwt } from '../_lib/auth.js'
import { createUserClient } from '../_lib/supabase-server.js'

type RequestLike = {
  method?: string
  body?: unknown
  headers?: Record<string, string | string[] | undefined>
}

type ResponseLike = {
  status: (code: number) => ResponseLike
  setHeader: (name: string, value: string) => void
  json: (payload: unknown) => void
  end: () => void
}

const setCors = (res: ResponseLike) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization')
}

export default async function handler(req: RequestLike, res: ResponseLike) {
  setCors(res)

  if (req.method === 'OPTIONS') {
    res.status(200).end()
    return
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const auth = await verifySupabaseJwt(req)
  const token = extractBearer(req)
  if (!auth.ok || !auth.user || !token) {
    res.status(401).json({ error: 'Unauthorized' })
    return
  }

  const body = req.body as { token?: string } | undefined
  if (!body || typeof body.token !== 'string' || body.token.length === 0) {
    res.status(400).json({ error: 'Invalid payload — require { token }' })
    return
  }

  try {
    const supabase = createUserClient(token)
    const { error } = await supabase
      .from('push_tokens')
      .delete()
      .eq('user_id', auth.user.id)
      .eq('token', body.token)

    if (error) {
      console.error('[push/unregister] delete failed', error.message)
      res.status(502).json({ error: 'Upstream error' })
      return
    }

    res.status(200).json({ data: { unregistered: true } })
  } catch (err) {
    console.error('[push/unregister] error', err)
    res.status(500).json({ error: 'Internal error' })
  }
}
