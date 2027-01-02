import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestLike, ResponseLike } from '../_lib/http';

const { selectMock, fromMock } = vi.hoisted(() => {
  const selectMock = vi.fn();
  const fromMock = vi.fn(() => ({ select: selectMock }));
  return { selectMock, fromMock };
});

vi.mock('../_lib/supabase-server.js', () => ({
  createAnonClient: () => ({ from: fromMock }),
}));
vi.mock('../_lib/supabase-server.ts', () => ({
  createAnonClient: () => ({ from: fromMock }),
}));
vi.mock('../_lib/supabase-server', () => ({
  createAnonClient: () => ({ from: fromMock }),
}));

import handler from '../health';

const ENV_KEYS = [
  'SUPABASE_URL',
  'VITE_SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'VITE_SUPABASE_ANON_KEY',
] as const;

function makeResponse() {
  const state: { status: number; body: unknown } = { status: 0, body: null };
  const res = {
    status(code: number) {
      state.status = code;
      return res;
    },
    setHeader() {},
    json(payload: unknown) {
      state.body = payload;
    },
    end() {},
  };
  return { res: res as ResponseLike, state };
}

describe('GET /api/health', () => {
  const previous: Record<string, string | undefined> = {};

  beforeEach(() => {
    selectMock.mockReset();
    fromMock.mockClear();
    for (const key of ENV_KEYS) {
      previous[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });

  it('returns 503 db:false when Supabase anon config is missing', async () => {
    const { res, state } = makeResponse();
    await handler({ method: 'GET' } as RequestLike, res);
    expect(state.status).toBe(503);
    expect(state.body).toMatchObject({ status: 'degraded', service: 'pulse', db: false });
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('returns 200 db:true after a venues head count', async () => {
    process.env.SUPABASE_URL = 'https://pulse.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key';
    selectMock.mockResolvedValue({ count: 606, error: null });

    const { res, state } = makeResponse();
    await handler({ method: 'GET' } as RequestLike, res);

    expect(fromMock).toHaveBeenCalledWith('venues');
    expect(selectMock).toHaveBeenCalledWith('id', { count: 'exact', head: true });
    expect(state.status).toBe(200);
    expect(state.body).toMatchObject({ status: 'ok', service: 'pulse', db: true });
  });

  it('returns 503 db:false when the venues read fails', async () => {
    process.env.VITE_SUPABASE_URL = 'https://pulse.supabase.co';
    process.env.VITE_SUPABASE_ANON_KEY = 'anon-key';
    selectMock.mockResolvedValue({ count: null, error: { message: 'offline' } });

    const { res, state } = makeResponse();
    await handler({ method: 'GET' } as RequestLike, res);

    expect(state.status).toBe(503);
    expect(state.body).toMatchObject({ db: false, status: 'degraded' });
  });

  it('returns 503 db:false when the client throws', async () => {
    process.env.SUPABASE_URL = 'https://pulse.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key';
    selectMock.mockRejectedValue(new Error('network'));

    const { res, state } = makeResponse();
    await handler({ method: 'GET' } as RequestLike, res);
    expect(state.status).toBe(503);
    expect(state.body).toMatchObject({ db: false });
  });

  it('does not probe the database for other methods', async () => {
    process.env.SUPABASE_URL = 'https://pulse.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key';
    const options = makeResponse();
    await handler({ method: 'OPTIONS' } as RequestLike, options.res);
    expect(options.state.status).toBe(200);
    const post = makeResponse();
    await handler({ method: 'POST' } as RequestLike, post.res);
    expect(post.state.status).toBe(405);
    expect(fromMock).not.toHaveBeenCalled();
  });
});
