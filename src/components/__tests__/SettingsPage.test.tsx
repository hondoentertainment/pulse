// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import type { User } from '@/lib/types'

const mockState = vi.hoisted(() => ({
  hasSupabaseConfig: false,
  pendingCount: 0,
  failedCount: 0,
  nextRetryInMs: null as number | null,
  lastAttemptAt: 1700000000000 as number | null,
  lastSyncedCount: 2,
  lastFailedCount: 0,
  lastBatchDurationMs: 145 as number | undefined,
  saveQuietHoursOk: false,
  clearQueue: vi.fn(),
  toastMessage: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('@github/spark/hooks', () => ({
  useKV: <T,>(_key: string, defaultValue: T) => [defaultValue, vi.fn()] as const,
}))

vi.mock('@/lib/supabase', () => ({
  get hasSupabaseConfig() {
    return mockState.hasSupabaseConfig
  },
}))

vi.mock('@/lib/data', () => ({
  USE_SUPABASE_BACKEND: false,
}))

vi.mock('@/lib/data/pulses', () => ({
  listMyPulseReports: vi.fn().mockResolvedValue([]),
}))

vi.mock('@/lib/data/surge-prefs', () => ({
  saveQuietHoursOnServer: vi.fn(() => Promise.resolve(mockState.saveQuietHoursOk)),
}))

vi.mock('@/lib/offline-queue', () => ({
  subscribeOfflineQueueChanges: () => () => undefined,
}))

vi.mock('@/lib/offline-sync', () => ({
  getCombinedPendingCount: () => mockState.pendingCount,
  clearAllOfflineQueues: () => {
    mockState.clearQueue()
    mockState.pendingCount = 0
    mockState.failedCount = 0
  },
  getCombinedQueueSyncStatus: () => ({
    lastAttemptAt: mockState.lastAttemptAt,
    lastSyncedCount: mockState.lastSyncedCount,
    lastFailedCount: mockState.lastFailedCount,
    lastBatchDurationMs: mockState.lastBatchDurationMs,
  }),
  getCombinedQueueRetryInfo: () => ({
    failedCount: mockState.failedCount,
    nextRetryInMs: mockState.nextRetryInMs,
  }),
}))

vi.mock('sonner', () => ({
  toast: {
    message: (...args: unknown[]) => mockState.toastMessage(...args),
    success: (...args: unknown[]) => mockState.toastSuccess(...args),
  },
}))

import { SettingsPage } from '@/components/SettingsPage'

const baseUser: User = {
  id: 'user-1',
  username: 'alex',
  friends: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  favoriteVenues: [],
}

describe('SettingsPage', () => {
  beforeEach(() => {
    mockState.hasSupabaseConfig = false
    mockState.pendingCount = 0
    mockState.failedCount = 0
    mockState.nextRetryInMs = null
    mockState.lastBatchDurationMs = 145
    mockState.saveQuietHoursOk = false
    mockState.clearQueue.mockClear()
    mockState.toastMessage.mockClear()
    mockState.toastSuccess.mockClear()
    localStorage.clear()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllEnvs()
  })

  it('renders plain copy without backend jargon and keeps core settings cards intact', () => {
    vi.stubEnv('DEV', false)
    const { container } = render(
      <SettingsPage
        currentUser={baseUser}
        onBack={vi.fn()}
        onUpdateUser={vi.fn()}
      />,
    )

    const text = container.textContent ?? ''
    expect(text).toContain('Sign in to view the reports you have submitted.')
    expect(text).toContain('You can mute alerts for any venue directly from its venue page.')
    expect(text).toContain('Surge quiet hours')

    expect(text).not.toMatch(/Supabase/i)
    expect(text).not.toMatch(/pulse_reports/i)
    expect(text).not.toMatch(/Vercel/i)
    expect(text).not.toMatch(/VAPID/i)
    expect(text).not.toMatch(/Signal Web Push/i)
    expect(text).not.toMatch(/storageKey/i)
    expect(text).not.toMatch(/Seattle/i)

    // Core working cards stay intact
    expect(screen.getByText('Notifications')).toBeTruthy()
    expect(screen.getByText('Privacy & Presence')).toBeTruthy()
    expect(screen.getByText('Display')).toBeTruthy()
    expect(screen.getByText('Accessibility')).toBeTruthy()
    expect(screen.getByText('Install App')).toBeTruthy()
    expect(screen.getByText('Data & Account')).toBeTruthy()

    // Language card is removed
    expect(screen.queryByText('Language')).toBeNull()
  })

  it('shows a plain quiet-hours toast without database column or VAPID jargon', async () => {
    vi.stubEnv('DEV', false)
    render(
      <SettingsPage
        currentUser={baseUser}
        onBack={vi.fn()}
        onUpdateUser={vi.fn()}
      />,
    )

    const startInput = screen.getByLabelText('Quiet hours start')
    fireEvent.change(startInput, { target: { value: '22' } })

    await waitFor(() => {
      expect(mockState.toastMessage).toHaveBeenCalledTimes(1)
    })

    const [title, options] = mockState.toastMessage.mock.calls[0] as [string, { description?: string }]
    const toastText = `${title} ${options?.description ?? ''}`
    expect(toastText).toContain('Quiet hours saved on this device')
    expect(toastText).not.toMatch(/VAPID/i)
    expect(toastText).not.toMatch(/columns/i)
    expect(toastText).not.toMatch(/Web Push/i)
    expect(toastText).not.toMatch(/no-op/i)
  })

  it('hides the City Simulator card in production builds even if onCityChange is passed', () => {
    vi.stubEnv('DEV', false)
    render(
      <SettingsPage
        currentUser={baseUser}
        onBack={vi.fn()}
        onUpdateUser={vi.fn()}
        onCityChange={vi.fn()}
      />,
    )

    expect(screen.queryByText('City')).toBeNull()
    expect(screen.queryByText(/Simulate being in a different city/i)).toBeNull()
  })

  it('hides the City Simulator card when Supabase is configured', () => {
    vi.stubEnv('DEV', true)
    mockState.hasSupabaseConfig = true
    render(
      <SettingsPage
        currentUser={baseUser}
        onBack={vi.fn()}
        onUpdateUser={vi.fn()}
        onCityChange={vi.fn()}
      />,
    )

    expect(screen.queryByText('City')).toBeNull()
  })

  it('renders the City Simulator card in dev builds without Supabase when onCityChange is provided', () => {
    vi.stubEnv('DEV', true)
    mockState.hasSupabaseConfig = false
    const onCityChange = vi.fn()
    render(
      <SettingsPage
        currentUser={baseUser}
        onBack={vi.fn()}
        onUpdateUser={vi.fn()}
        onCityChange={onCityChange}
      />,
    )

    expect(screen.getByText('City')).toBeTruthy()
    fireEvent.click(screen.getByText('New York'))
    expect(onCityChange).toHaveBeenCalledTimes(1)
  })

  it('hides the Offline Queue card when zero items are pending or failed', () => {
    vi.stubEnv('DEV', false)
    mockState.pendingCount = 0
    mockState.failedCount = 0
    render(
      <SettingsPage
        currentUser={baseUser}
        onBack={vi.fn()}
        onUpdateUser={vi.fn()}
      />,
    )

    expect(screen.queryByText('Offline Queue')).toBeNull()
  })

  it('shows the Offline Queue card without millisecond timing details in production when items are queued and clears queue on click', () => {
    vi.stubEnv('DEV', false)
    mockState.pendingCount = 3
    mockState.failedCount = 0
    render(
      <SettingsPage
        currentUser={baseUser}
        onBack={vi.fn()}
        onUpdateUser={vi.fn()}
      />,
    )

    expect(screen.getByText('Offline Queue')).toBeTruthy()
    expect(screen.getByText('3 pending')).toBeTruthy()
    expect(screen.queryByText(/Batch duration/i)).toBeNull()
    expect(screen.queryByText(/Last sync attempt/i)).toBeNull()
    expect(screen.queryByText(/145ms/i)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Clear Queue/i }))
    expect(mockState.clearQueue).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Offline Queue')).toBeNull()
  })
})
