import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { User } from '@/lib/types'

vi.mock('@github/spark/hooks', () => ({
  useKV: <T,>(_key: string, initial: T) => [initial, vi.fn(), vi.fn()],
}))

const fetchQuietHoursMock = vi.fn()
const saveQuietHoursMock = vi.fn()
const getWebPushStatusMock = vi.fn()
const subscribeWebPushMock = vi.fn()
const unsubscribeWebPushMock = vi.fn()
const readViteVapidPublicKeyMock = vi.fn()
const persistWebPushSubscriptionMock = vi.fn()
const removeWebPushSubscriptionMock = vi.fn()

vi.mock('@/lib/data/surge-prefs', () => ({
  fetchQuietHoursFromServer: (...args: unknown[]) => fetchQuietHoursMock(...args),
  saveQuietHoursOnServer: (...args: unknown[]) => saveQuietHoursMock(...args),
}))

vi.mock('@/lib/web-push-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/web-push-client')>()
  return {
    ...actual,
    getWebPushStatus: (...args: unknown[]) => getWebPushStatusMock(...args),
    subscribeWebPush: (...args: unknown[]) => subscribeWebPushMock(...args),
    unsubscribeWebPush: (...args: unknown[]) => unsubscribeWebPushMock(...args),
    readViteVapidPublicKey: (...args: unknown[]) => readViteVapidPublicKeyMock(...args),
  }
})

vi.mock('@/lib/data/web-push-subscriptions', () => ({
  persistWebPushSubscription: (...args: unknown[]) => persistWebPushSubscriptionMock(...args),
  removeWebPushSubscription: (...args: unknown[]) => removeWebPushSubscriptionMock(...args),
}))

import { SettingsPage } from '../SettingsPage'

const demoUser: User = {
  id: 'u-1',
  username: 'alex',
  friends: [],
  favoriteVenues: [],
  createdAt: '2026-01-01T00:00:00.000Z',
}

describe('SettingsPage Notifications & Web Push lifecycle', () => {
  beforeEach(() => {
    window.localStorage.clear()
    fetchQuietHoursMock.mockReset()
    saveQuietHoursMock.mockReset()
    getWebPushStatusMock.mockReset()
    subscribeWebPushMock.mockReset()
    unsubscribeWebPushMock.mockReset()
    readViteVapidPublicKeyMock.mockReset()
    persistWebPushSubscriptionMock.mockReset()
    removeWebPushSubscriptionMock.mockReset()

    fetchQuietHoursMock.mockResolvedValue(null)
    saveQuietHoursMock.mockResolvedValue(true)
    getWebPushStatusMock.mockResolvedValue({ status: 'unsubscribed', endpoint: null })
    readViteVapidPublicKeyMock.mockReturnValue('BPublicVapidKey')
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('hydrates quiet hours from Supabase on mount inside the Notifications card without Seattle label', async () => {
    fetchQuietHoursMock.mockResolvedValue({
      start: 22,
      end: 7,
      timezone: 'America/New_York',
    })

    render(<SettingsPage currentUser={demoUser} onBack={vi.fn()} onUpdateUser={vi.fn()} />)

    const quietSection = screen.getByTestId('surge-quiet-hours')
    expect(quietSection.textContent).not.toContain('(Seattle)')

    await waitFor(() => {
      expect((screen.getByLabelText('Quiet hours start') as HTMLInputElement).value).toBe('22')
      expect((screen.getByLabelText('Quiet hours end') as HTMLInputElement).value).toBe('7')
      expect(screen.getByTestId('quiet-hours-timezone')).toHaveTextContent('America/New_York')
    })
  })

  it('rejects out-of-range quiet hours and debounces valid Supabase writes', async () => {
    vi.useFakeTimers()

    render(<SettingsPage currentUser={demoUser} onBack={vi.fn()} onUpdateUser={vi.fn()} />)

    const startInput = screen.getByLabelText('Quiet hours start')
    const endInput = screen.getByLabelText('Quiet hours end')

    fireEvent.change(startInput, { target: { value: '25' } })
    expect(screen.getByRole('alert')).toHaveTextContent('0 to 23')

    await act(async () => {
      vi.advanceTimersByTime(600)
    })
    expect(saveQuietHoursMock).not.toHaveBeenCalled()

    fireEvent.change(startInput, { target: { value: '2' } })
    fireEvent.change(startInput, { target: { value: '22' } })
    fireEvent.change(endInput, { target: { value: '7' } })

    expect(saveQuietHoursMock).not.toHaveBeenCalled()

    await act(async () => {
      vi.advanceTimersByTime(500)
    })

    expect(saveQuietHoursMock).toHaveBeenCalledTimes(1)
    expect(saveQuietHoursMock).toHaveBeenCalledWith(
      { start: 22, end: 7 },
      expect.any(String),
    )
  })

  it('lets a user subscribe and unsubscribe Web Push from Settings Notifications card', async () => {
    subscribeWebPushMock.mockImplementation(async (deps: { persist?: (sub: PushSubscriptionJSON) => Promise<void> }) => {
      const sub = { endpoint: 'https://push.example/1', keys: { p256dh: 'p', auth: 'a' } }
      await deps.persist?.(sub)
      return { ok: true, subscription: sub }
    })
    unsubscribeWebPushMock.mockImplementation(async (deps: { remove?: (endpoint: string) => Promise<void> }) => {
      await deps.remove?.('https://push.example/1')
      return { ok: true, subscription: { endpoint: 'https://push.example/1' } }
    })

    render(<SettingsPage currentUser={demoUser} onBack={vi.fn()} onUpdateUser={vi.fn()} />)

    const row = screen.getByTestId('web-push-lifecycle-row')
    const enableBtn = await within(row).findByTestId('web-push-subscribe')
    fireEvent.click(enableBtn)

    await waitFor(() => {
      expect(subscribeWebPushMock).toHaveBeenCalledTimes(1)
      expect(persistWebPushSubscriptionMock).toHaveBeenCalledWith(
        expect.objectContaining({
          endpoint: 'https://push.example/1',
          timezone: expect.any(String),
        }),
      )
      expect(within(row).getByTestId('web-push-status-badge')).toHaveTextContent('Enabled')
    })

    const disableBtn = within(row).getByTestId('web-push-unsubscribe')
    fireEvent.click(disableBtn)

    await waitFor(() => {
      expect(unsubscribeWebPushMock).toHaveBeenCalledTimes(1)
      expect(removeWebPushSubscriptionMock).toHaveBeenCalledWith('https://push.example/1')
      expect(within(row).getByTestId('web-push-status-badge')).toHaveTextContent('Off')
    })
  })

  it('keeps missing VAPID keys as an honest no-op', async () => {
    getWebPushStatusMock.mockResolvedValue({ status: 'missing_vapid', endpoint: null })
    readViteVapidPublicKeyMock.mockReturnValue(null)

    render(<SettingsPage currentUser={demoUser} onBack={vi.fn()} onUpdateUser={vi.fn()} />)

    const row = screen.getByTestId('web-push-lifecycle-row')
    await waitFor(() => {
      expect(within(row).getByTestId('web-push-status-badge')).toHaveTextContent('Not configured')
    })
    expect(within(row).getByTestId('web-push-unavailable')).toBeDisabled()
  })
})
