// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import {
  setAnalyticsAdapter,
  type TrackedEvent,
} from '@/lib/observability/analytics'
import { resetFunnelSessionForTests } from '@/lib/funnel-events'

const { authCallbacks, supabaseMock } = vi.hoisted(() => {
  type AuthCallback = (event: string, session: unknown) => void
  const authCallbacks: AuthCallback[] = []
  const supabaseMock = {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      getUser: async () => ({ data: { user: null } }),
      onAuthStateChange: (cb: AuthCallback) => {
        authCallbacks.push(cb)
        return {
          data: {
            subscription: {
              unsubscribe: () => {
                const idx = authCallbacks.indexOf(cb)
                if (idx >= 0) authCallbacks.splice(idx, 1)
              },
            },
          },
        }
      },
      signInAnonymously: async () => ({ error: null }),
      signInWithOAuth: async () => ({ error: null }),
      signInWithOtp: async () => ({ error: null }),
      signOut: async () => ({ error: null }),
    },
  }
  return { authCallbacks, supabaseMock }
})

vi.mock('@/lib/supabase', async () => {
  const actual = await vi.importActual<typeof import('@/lib/supabase')>('@/lib/supabase')
  return {
    ...actual,
    supabase: supabaseMock,
    hasSupabaseConfig: true,
    hasPlaceholderCredentials: () => false,
    isE2EAuthBypassEnabled: false,
  }
})

import { SupabaseAuthProvider, useSupabaseAuth } from '@/hooks/use-supabase-auth'

function Wrapper({ children }: { children: ReactNode }) {
  return <SupabaseAuthProvider>{children}</SupabaseAuthProvider>
}

describe('SupabaseAuthProvider auth_complete funnel tracking', () => {
  const captured: TrackedEvent[] = []

  beforeEach(() => {
    captured.length = 0
    authCallbacks.length = 0
    resetFunnelSessionForTests()
    setAnalyticsAdapter({
      name: 'test',
      track(event) {
        captured.push(event)
      },
    })
  })

  it('emits auth_complete once on SIGNED_IN without PII', async () => {
    const { result } = renderHook(() => useSupabaseAuth(), { wrapper: Wrapper })
    await waitFor(() => expect(result.current.isLoading).toBe(false))

    const session = {
      access_token: 'tok',
      user: {
        id: 'user-auth-1',
        email: 'secret@example.com',
        app_metadata: { provider: 'google' },
        user_metadata: {},
      },
    }

    await act(async () => {
      for (const cb of authCallbacks) cb('SIGNED_IN', session)
      for (const cb of authCallbacks) cb('SIGNED_IN', session)
    })

    const authComplete = captured.filter((e) => e.name === 'auth_complete')
    expect(authComplete).toHaveLength(1)
    expect(authComplete[0].props).toEqual(
      expect.objectContaining({
        guest: false,
        method: 'google',
        sessionId: expect.any(String),
      }),
    )
    expect(authComplete[0].props).not.toHaveProperty('userId')
    expect(JSON.stringify(authComplete[0].props)).not.toContain('user-auth-1')
    expect(JSON.stringify(authComplete[0].props)).not.toContain('secret@example.com')
  })
})
