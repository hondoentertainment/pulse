// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OpsQueuePage } from '@/components/OpsQueuePage'

const { authState, decideOpsClaim, listOpsClaims, listOpsReports } = vi.hoisted(() => ({
  authState: {
    session: { user: { app_metadata: { role: 'user' } } } as {
      user: { app_metadata: { role: string } }
    },
    isPlaceholder: false,
    isLoading: false,
  },
  decideOpsClaim: vi.fn(),
  listOpsClaims: vi.fn(),
  listOpsReports: vi.fn(),
}))

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
}))

vi.mock('@/hooks/use-supabase-auth', () => ({
  useSupabaseAuth: () => authState,
}))

vi.mock('@/lib/ops-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ops-client')>('@/lib/ops-client')
  return {
    ...actual,
    decideOpsClaim,
    listOpsClaims,
    listOpsReports,
  }
})

describe('OpsQueuePage', () => {
  beforeEach(() => {
    authState.session = { user: { app_metadata: { role: 'user' } } }
    authState.isPlaceholder = false
    authState.isLoading = false
    decideOpsClaim.mockReset()
    decideOpsClaim.mockResolvedValue(undefined)
    listOpsClaims.mockReset()
    listOpsReports.mockReset()
    listOpsReports.mockResolvedValue([])
  })

  it('keeps the runbook path when the signed-in user is not admin', () => {
    render(<OpsQueuePage />)
    expect(screen.getByRole('heading', { name: /Ops queue/i })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /Admin role required/i })).toBeInTheDocument()
    expect(screen.getAllByText(/app_metadata.role = admin/).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: 'Verify' })).not.toBeInTheDocument()
  })

  it('renders claim evidence, work email, user id, and requires a custom rejection reason', async () => {
    authState.session = { user: { app_metadata: { role: 'admin' } } }
    listOpsClaims.mockResolvedValue([{
      id: 'c1',
      venue_id: 'v1',
      user_id: 'user-9',
      status: 'pending',
      created_at: '2026-09-12T01:00:00.000Z',
      venue_name: 'Neumos',
      neighborhood: 'Capitol Hill',
      evidence: 'I am the general manager at Neumos',
      notes: 'Booking contact on file',
      work_email: 'gm@neumos.com',
      work_email_confirmed_at: '2026-09-12T01:02:00.000Z',
      domain_matches: true,
      matched_domain: 'neumos.com',
      events: [{
        id: 'ev-1',
        claim_id: 'c1',
        actor_id: 'admin-1',
        event_type: 'rejected',
        reason: 'Missing venue contact',
        created_at: '2026-09-10T01:00:00.000Z',
      }],
    }])
    listOpsReports.mockResolvedValue([{
      id: 'r1',
      pulse_id: 'p1',
      reporter_id: 'reporter-secret',
      reason: 'spam',
      details: 'bots in the line',
      created_at: '2026-09-12T01:00:00.000Z',
      status: 'pending',
      reviewed_at: null,
    }])

    render(<OpsQueuePage />)

    expect(await screen.findByText('Neumos')).toBeInTheDocument()
    expect(screen.getByText(/Capitol Hill · Pending ·/)).toBeInTheDocument()
    expect(screen.getByText('Work email confirmed')).toBeInTheDocument()
    expect(screen.getByText(/gm@neumos.com/)).toBeInTheDocument()
    expect(screen.getByText(/matches neumos.com/)).toBeInTheDocument()
    expect(screen.getByText('user-9')).toBeInTheDocument()
    expect(screen.getByText(/"I am the general manager at Neumos"/)).toBeInTheDocument()
    expect(screen.getByText(/Missing venue contact/)).toBeInTheDocument()
    expect(screen.getByText('spam')).toBeInTheDocument()
    expect(screen.getByText('bots in the line')).toBeInTheDocument()
    expect(screen.queryByText('reporter-secret')).not.toBeInTheDocument()

    // Reject is disabled until a non-empty rejection reason is entered
    const rejectBtn = screen.getByRole('button', { name: 'Reject' })
    expect(rejectBtn).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Verify' }))
    await waitFor(() => {
      expect(decideOpsClaim).toHaveBeenCalledWith({ claimId: 'c1', status: 'verified' })
    })

    const reasonInput = screen.getByLabelText(/Rejection reason/i)
    fireEvent.change(reasonInput, { target: { value: 'Need a work email on neumos.com' } })
    expect(rejectBtn).toBeEnabled()

    fireEvent.click(rejectBtn)
    await waitFor(() => {
      expect(decideOpsClaim).toHaveBeenCalledWith({
        claimId: 'c1',
        status: 'rejected',
        notes: 'Need a work email on neumos.com',
      })
    })
  })
})
