// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'

const { authState, identifyMock, supabaseMock } = vi.hoisted(() => {
  type AuthCallback = (event: string, session: unknown) => void
  const authState = {
    session: null as { user: { id: string; email?: string; user_metadata?: Record<string, unknown> } } | null,
    callbacks: [] as AuthCallback[],
  }
  const identifyMock = vi.fn()
  const supabaseMock = {
    auth: {
      getSession: async () => ({ data: { session: authState.session } }),
      getUser: async () => ({ data: { user: authState.session?.user ?? null } }),
      onAuthStateChange: (cb: AuthCallback) => {
        authState.callbacks.push(cb)
        return {
          data: {
            subscription: {
              unsubscribe: () => {
                authState.callbacks = authState.callbacks.filter((c) => c !== cb)
              },
            },
          },
        }
      },
      signOut: async () => ({ error: null }),
    },
  }
  return { authState, identifyMock, supabaseMock }
})

vi.mock('@/lib/supabase', async () => {
  const actual = await vi.importActual<typeof import('@/lib/supabase')>('@/lib/supabase')
  return {
    ...actual,
    supabase: supabaseMock,
    hasSupabaseConfig: true,
    isE2EAuthBypassEnabled: false,
    hasPlaceholderCredentials: () => false,
  }
})

vi.mock('@/lib/auth-profile', () => ({
  createFallbackProfile: (user: { id: string }) => ({
    id: user.id,
    username: 'tester',
    friends: [],
    createdAt: '2026-01-01T00:00:00.000Z',
  }),
  fetchOrCreateProfile: async (_sb: unknown, user: { id: string }) => ({
    id: user.id,
    username: 'tester',
    friends: [],
    createdAt: '2026-01-01T00:00:00.000Z',
  }),
}))

vi.mock('@/lib/observability/analytics', () => ({
  identify: (...args: unknown[]) => identifyMock(...args),
}))

import { SupabaseAuthProvider, useSupabaseAuth } from '@/hooks/use-supabase-auth'

function Wrapper({ children }: { children: ReactNode }) {
  return <SupabaseAuthProvider>{children}</SupabaseAuthProvider>
}

function fireAuthChange(event: string, session: typeof authState.session) {
  authState.session = session
  for (const cb of authState.callbacks) cb(event, session)
}

describe('useSupabaseAuth analytics identify wiring', () => {
  beforeEach(() => {
    authState.session = null
    authState.callbacks = []
    identifyMock.mockReset()
  })

  it('calls identify(user.id) on initial session hydration', async () => {
    authState.session = {
      user: { id: 'user-hydrated-1', email: 'hydrated@example.com', user_metadata: {} },
    }
    const { result } = renderHook(() => useSupabaseAuth(), { wrapper: Wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(identifyMock).toHaveBeenCalledWith('user-hydrated-1')
  })

  it('calls identify(null) on initial null session, identify(user.id) on sign-in, and identify(null) on sign-out', async () => {
    const { result } = renderHook(() => useSupabaseAuth(), { wrapper: Wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(identifyMock).toHaveBeenCalledWith(null)

    await act(async () => {
      fireAuthChange('SIGNED_IN', {
        user: { id: 'user-signed-in-2', email: 'user@example.com', user_metadata: {} },
      })
    })
    await waitFor(() => expect(result.current.user?.id).toBe('user-signed-in-2'))
    expect(identifyMock).toHaveBeenCalledWith('user-signed-in-2')

    await act(async () => {
      fireAuthChange('SIGNED_OUT', null)
    })
    expect(result.current.user).toBeNull()
    expect(identifyMock).toHaveBeenLastCalledWith(null)
  })
})
