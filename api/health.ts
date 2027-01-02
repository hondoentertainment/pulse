import { createAnonClient } from './_lib/supabase-server.js';

type RequestLike = {
  method?: string;
};

type ResponseLike = {
  status: (code: number) => ResponseLike;
  setHeader: (name: string, value: string) => void;
  json: (payload: unknown) => void;
  end: () => void;
};

const HEALTH_TIMEOUT_MS = 4000;

/**
 * Liveness plus a cheap anon catalog read.
 * GET /api/health → 200 { status: "ok", db: true, ... }
 * A failed or unconfigured venues head-count → 503 { db: false }.
 */
export default async function handler(req: RequestLike, res: ResponseLike): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const db = await venueCatalogReachable();
  res.status(db ? 200 : 503).json({
    status: db ? 'ok' : 'degraded',
    service: 'pulse',
    db,
    timestamp: new Date().toISOString(),
  });
}

function anonConfigured(): boolean {
  const env =
    (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL || '';
  const anonKey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '';
  if (!url || !anonKey) return false;
  if (url.includes('placeholder') || anonKey.includes('placeholder')) return false;
  return true;
}

async function venueCatalogReachable(): Promise<boolean> {
  if (!anonConfigured()) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const supabase = createAnonClient();
    const query = supabase.from('venues').select('id', { count: 'exact', head: true });
    const result = await Promise.race([
      query,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('health check timed out')), HEALTH_TIMEOUT_MS);
      }),
    ]);
    return !result.error && typeof result.count === 'number';
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
