// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthGate } from '@/components/AuthGate'
import { AUTH_GATE_COPY } from '@/lib/guest-discovery'

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: { children?: React.ReactNode }) => <div {...props}>{children}</div>,
  },
}))

vi.mock('@phosphor-icons/react', () => ({
  Envelope: () => <span />,
  CircleNotch: () => <span />,
}))

const authState = {
  signInWithOAuth: vi.fn(),
  signInWithOtp: vi.fn(),
  authError: null as string | null,
  isLoading: false,
  isPlaceholder: false,
}

vi.mock('@/hooks/use-supabase-auth', () => ({
  useSupabaseAuth: () => authState,
}))

const { trackMock, trackFunnelMock } = vi.hoisted(() => ({
  trackMock: vi.fn(),
  trackFunnelMock: vi.fn(),
}))

vi.mock('@/lib/observability/analytics', () => ({
  track: trackMock,
}))

vi.mock('@/lib/funnel-events', () => ({
  trackFunnel: trackFunnelMock,
}))

describe('AuthGate', () => {
  beforeEach(() => {
    authState.isPlaceholder = false
    authState.signInWithOAuth.mockReset()
    authState.signInWithOtp.mockReset()
    trackMock.mockReset()
    trackFunnelMock.mockReset()
  })

  it('hides sign-in actions when the backend is not configured', () => {
    authState.isPlaceholder = true
    render(
      <MemoryRouter>
        <AuthGate />
      </MemoryRouter>,
    )
    expect(screen.getByText(AUTH_GATE_COPY.unconfigured)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: AUTH_GATE_COPY.magicLink })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: AUTH_GATE_COPY.browse })).toHaveAttribute('href', '/')
    authState.isPlaceholder = false
  })

  it('puts email first, explains why sign in, and keeps a map browse escape', () => {
    authState.isPlaceholder = false
    render(
      <MemoryRouter>
        <AuthGate />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: AUTH_GATE_COPY.title })).toBeInTheDocument()
    expect(screen.getByText(AUTH_GATE_COPY.why)).toBeInTheDocument()
    const email = screen.getByLabelText('Email')
    const magic = screen.getByRole('button', { name: AUTH_GATE_COPY.magicLink })
    const google = screen.getByRole('button', { name: 'Continue with Google' })
    expect(email.compareDocumentPosition(magic) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(magic.compareDocumentPosition(google) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('link', { name: AUTH_GATE_COPY.browse })).toHaveAttribute('href', '/')
    expect(screen.queryByText(/signal/i)).not.toBeInTheDocument()
  })

  it('emits zero auth_start events on mount without clicking a sign-in button', () => {
    render(
      <MemoryRouter>
        <AuthGate />
      </MemoryRouter>,
    )
    expect(trackFunnelMock).not.toHaveBeenCalled()
    expect(trackMock).not.toHaveBeenCalled()
  })

  it('emits exactly one auth_start event when clicking Google sign-in', async () => {
    authState.signInWithOAuth.mockResolvedValue(undefined)
    render(
      <MemoryRouter>
        <AuthGate />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }))

    await waitFor(() => {
      expect(authState.signInWithOAuth).toHaveBeenCalledWith('google')
    })
    expect(trackFunnelMock).toHaveBeenCalledTimes(1)
    expect(trackFunnelMock).toHaveBeenCalledWith('auth_start', { guest: true, method: 'google' })
  })

  it('emits exactly one auth_start event when submitting magic-link sign-in', async () => {
    authState.signInWithOtp.mockResolvedValue(undefined)
    render(
      <MemoryRouter>
        <AuthGate />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'user@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: AUTH_GATE_COPY.magicLink }))

    await waitFor(() => {
      expect(authState.signInWithOtp).toHaveBeenCalledWith('user@example.com')
    })
    expect(trackFunnelMock).toHaveBeenCalledTimes(1)
    expect(trackFunnelMock).toHaveBeenCalledWith('auth_start', { guest: true, method: 'otp' })
  })
})
