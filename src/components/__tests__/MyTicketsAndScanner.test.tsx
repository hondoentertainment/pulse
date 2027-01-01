// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi, beforeEach } from 'vitest'

const {
  listTicketsMock,
  refundTicketMock,
  initiateTransferMock,
  cancelPurchaseMock,
  verifyTicketMock,
  renderQrDataUrlMock,
  getSessionMock,
  isFeatureEnabledMock,
  useVenueStaffStatusMock,
} = vi.hoisted(() => ({
  listTicketsMock: vi.fn(),
  refundTicketMock: vi.fn(),
  initiateTransferMock: vi.fn(),
  cancelPurchaseMock: vi.fn(),
  verifyTicketMock: vi.fn(),
  renderQrDataUrlMock: vi.fn(),
  getSessionMock: vi.fn(),
  isFeatureEnabledMock: vi.fn(),
  useVenueStaffStatusMock: vi.fn(),
}))

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...p }: React.HTMLAttributes<HTMLDivElement>) => <div {...p}>{children}</div>,
  },
  AnimatePresence: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}))

vi.mock('@phosphor-icons/react', () => {
  const make = (n: string) => (p: React.HTMLAttributes<HTMLSpanElement>) => (
    <span data-testid={`icon-${n}`} {...p} />
  )
  return {
    Ticket: make('Ticket'),
    CaretLeft: make('CaretLeft'),
    QrCode: make('QrCode'),
    ArrowsLeftRight: make('ArrowsLeftRight'),
    ArrowCounterClockwise: make('ArrowCounterClockwise'),
    CalendarBlank: make('CalendarBlank'),
    MapPin: make('MapPin'),
    Clock: make('Clock'),
    X: make('X'),
  }
})

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('@/lib/ticketing-client', () => ({
  listTickets: (...args: unknown[]) => listTicketsMock(...args),
  refundTicket: (...args: unknown[]) => refundTicketMock(...args),
  initiateTransfer: (...args: unknown[]) => initiateTransferMock(...args),
}))

vi.mock('@/lib/staff-scanner-client', () => ({
  cancelPurchase: (...args: unknown[]) => cancelPurchaseMock(...args),
  verifyTicket: (...args: unknown[]) => verifyTicketMock(...args),
}))

vi.mock('@/lib/qr', () => ({
  renderQrDataUrl: (...args: unknown[]) => renderQrDataUrlMock(...args),
}))

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: (...args: unknown[]) => getSessionMock(...args),
    },
  },
}))

vi.mock('@/lib/feature-flags', () => ({
  isFeatureEnabled: (...args: unknown[]) => isFeatureEnabledMock(...args),
}))

vi.mock('@/hooks/use-venue-staff-status', () => ({
  useVenueStaffStatus: (...args: unknown[]) => useVenueStaffStatusMock(...args),
}))

import { MyTicketsPage } from '@/components/MyTicketsPage'
import { StaffScannerPage } from '@/components/ticketing/StaffScannerPage'
import type { VenueEvent } from '@/lib/events'
import type { Venue } from '@/lib/types'

const futureStart = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString()

const sampleEvent = {
  id: 'evt_1',
  venueId: 'v_1',
  title: 'Late Night House',
  startTime: futureStart,
  endTime: new Date(Date.now() + 76 * 60 * 60 * 1000).toISOString(),
  coverCharge: 30,
  rsvps: {},
  attendees: [],
} as unknown as VenueEvent

const sampleVenue = {
  id: 'v_1',
  name: 'Club Neon',
} as unknown as Venue

beforeEach(() => {
  listTicketsMock.mockReset()
  refundTicketMock.mockReset()
  initiateTransferMock.mockReset()
  cancelPurchaseMock.mockReset()
  verifyTicketMock.mockReset()
  renderQrDataUrlMock.mockReset()
  getSessionMock.mockReset()
  isFeatureEnabledMock.mockReset()
  useVenueStaffStatusMock.mockReset()

  getSessionMock.mockResolvedValue({ data: { session: { access_token: 'jwt_live_token' } } })
  renderQrDataUrlMock.mockResolvedValue('data:image/png;base64,QR_OK')
})

describe('MyTicketsPage live wiring', () => {
  it('renders QR from mergedTickets (serverTickets) and calls live refund, transfer, and cancel APIs', async () => {
    listTicketsMock.mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'tkt_paid_1',
          event_id: 'evt_1',
          venue_id: 'v_1',
          user_id: 'user_1',
          ticket_type: 'vip',
          price_cents: 5000,
          currency: 'usd',
          status: 'paid',
          stripe_payment_intent: 'pi_1',
          qr_code_secret: 'PULSE-TKT:tkt_paid_1:user_1:abcd1234',
          created_at: new Date().toISOString(),
          paid_at: new Date().toISOString(),
          refunded_at: null,
          transferred_at: null,
        },
        {
          id: 'tkt_pending_1',
          event_id: 'evt_1',
          venue_id: 'v_1',
          user_id: 'user_1',
          ticket_type: 'general_admission',
          price_cents: 3000,
          currency: 'usd',
          status: 'pending',
          stripe_payment_intent: 'cs_pending_1',
          qr_code_secret: null,
          created_at: new Date().toISOString(),
          paid_at: null,
          refunded_at: null,
          transferred_at: null,
        },
      ],
    })
    refundTicketMock.mockResolvedValue({
      ok: true,
      data: { ticket_id: 'tkt_paid_1', refund_id: 're_1', status: 'refunded' },
    })
    initiateTransferMock.mockResolvedValue({
      ok: true,
      data: { ticket_id: 'tkt_paid_1', transfer_token: 'tok_xyz' },
    })
    cancelPurchaseMock.mockResolvedValue({
      ok: true,
      data: { status: 'cancelled', ticketId: 'tkt_pending_1' },
    })

    render(
      <MyTicketsPage
        currentUserId="user_1"
        events={[sampleEvent]}
        venues={[sampleVenue]}
        onBack={() => {}}
      />,
    )

    // Wait for server tickets to hydrate
    const ticketCards = await screen.findAllByText('Late Night House')
    expect(ticketCards.length).toBeGreaterThanOrEqual(1)

    // Expand paid ticket -> QR code should be looked up in mergedTickets
    fireEvent.click(ticketCards[0])
    await waitFor(() =>
      expect(renderQrDataUrlMock).toHaveBeenCalledWith('PULSE-TKT:tkt_paid_1:user_1:abcd1234'),
    )
    expect(await screen.findByAltText('Ticket QR code')).toHaveAttribute(
      'src',
      'data:image/png;base64,QR_OK',
    )

    // Initiate transfer -> calls live ticketing-client.initiateTransfer
    fireEvent.click(screen.getByRole('button', { name: /transfer/i }))
    fireEvent.change(screen.getByPlaceholderText(/recipient user id/i), {
      target: { value: 'user_friend_2' },
    })
    fireEvent.click(screen.getByRole('button', { name: /confirm transfer/i }))
    await waitFor(() =>
      expect(initiateTransferMock).toHaveBeenCalledWith({
        ticket_id: 'tkt_paid_1',
        recipient_user_id: 'user_friend_2',
      }),
    )

    // Cancel pending ticket -> calls live staff-scanner-client.cancelPurchase with JWT
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }))
    await waitFor(() =>
      expect(cancelPurchaseMock).toHaveBeenCalledWith('tkt_pending_1', {
        authToken: 'jwt_live_token',
      }),
    )

    // Refund paid ticket -> calls live ticketing-client.refundTicket
    fireEvent.click(screen.getByRole('button', { name: /refund/i }))
    await waitFor(() =>
      expect(refundTicketMock).toHaveBeenCalledWith({ ticket_id: 'tkt_paid_1' }),
    )
  })
})

describe('StaffScannerPage auth token forwarding', () => {
  it('passes active Supabase access token to verifyTicket on scan submit', async () => {
    isFeatureEnabledMock.mockReturnValue(true)
    useVenueStaffStatusMock.mockReturnValue({
      isStaff: true,
      venues: [{ venueId: 'v_123456', role: 'door' }],
      loading: false,
    })
    verifyTicketMock.mockResolvedValue({
      ok: true,
      data: {
        status: 'ok',
        ticketId: 'tkt_1',
        attendeeInitials: 'AB',
        ticketType: 'vip',
        scannedAt: new Date().toISOString(),
      },
    })

    render(<StaffScannerPage currentUserId="staff_1" />)

    fireEvent.change(screen.getByLabelText(/manual entry/i), {
      target: { value: 'PULSE-TKT:tkt_1:user_1:abcd' },
    })
    fireEvent.click(screen.getByRole('button', { name: /verify/i }))

    await waitFor(() =>
      expect(verifyTicketMock).toHaveBeenCalledWith('PULSE-TKT:tkt_1:user_1:abcd', {
        authToken: 'jwt_live_token',
      }),
    )
    expect(await screen.findByText('Admitted')).toBeInTheDocument()
  })
})
