// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { InstallAffordance } from '@/components/InstallAffordance'
import { INSTALL_DISMISS_STORAGE_KEY } from '@/lib/install-affordance'
import { PUSH_NOTIFY_TRIGGER_KEY } from '@/lib/push-notify-affordance'

const pwaState = {
  canInstall: false,
  isInstalled: false,
  platform: 'desktop' as const,
}
const showInstallPromptMock = vi.fn<() => Promise<boolean>>()

vi.mock('@/lib/pwa', () => ({
  getInstallState: () => ({ ...pwaState }),
  listenForInstallPrompt: () => () => undefined,
  showInstallPrompt: () => showInstallPromptMock(),
}))

describe('InstallAffordance', () => {
  beforeEach(() => {
    window.localStorage.removeItem(INSTALL_DISMISS_STORAGE_KEY)
    window.sessionStorage.removeItem(PUSH_NOTIFY_TRIGGER_KEY)
    pwaState.canInstall = false
    pwaState.isInstalled = false
    pwaState.platform = 'desktop'
    showInstallPromptMock.mockReset()
  })

  it('shows a non-blocking install path on desktop without beforeinstallprompt', () => {
    render(<InstallAffordance />)
    expect(screen.getByRole('region', { name: 'Install Pulse' })).toBeInTheDocument()
    expect(screen.getByText(/browser menu/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Not now' })).toBeInTheDocument()
  })

  it('dismisses locally and does not nag again', () => {
    const { rerender } = render(<InstallAffordance />)
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    expect(window.localStorage.getItem(INSTALL_DISMISS_STORAGE_KEY)).toBe('1')
    rerender(<InstallAffordance />)
    expect(screen.queryByRole('region', { name: 'Install Pulse' })).not.toBeInTheDocument()
  })

  it('keeps the card retryable and skips push opt-in / onInstalled when native prompt is dismissed', async () => {
    pwaState.canInstall = true
    showInstallPromptMock.mockResolvedValue(false)
    const onInstalled = vi.fn()

    render(<InstallAffordance onInstalled={onInstalled} />)
    fireEvent.click(screen.getByRole('button', { name: /Install Pulse/i }))

    await waitFor(() => {
      expect(showInstallPromptMock).toHaveBeenCalledTimes(1)
    })
    expect(onInstalled).not.toHaveBeenCalled()
    expect(window.localStorage.getItem(INSTALL_DISMISS_STORAGE_KEY)).toBeNull()
    expect(window.sessionStorage.getItem(PUSH_NOTIFY_TRIGGER_KEY)).toBeNull()
    expect(screen.getByRole('region', { name: 'Install Pulse' })).toBeInTheDocument()
  })

  it('offers push notifications, calls onInstalled, and hides only after native prompt acceptance', async () => {
    pwaState.canInstall = true
    showInstallPromptMock.mockResolvedValue(true)
    const onInstalled = vi.fn()

    render(<InstallAffordance onInstalled={onInstalled} />)
    fireEvent.click(screen.getByRole('button', { name: /Install Pulse/i }))

    await waitFor(() => {
      expect(onInstalled).toHaveBeenCalledTimes(1)
    })
    expect(window.localStorage.getItem(INSTALL_DISMISS_STORAGE_KEY)).toBe('1')
    expect(window.sessionStorage.getItem(PUSH_NOTIFY_TRIGGER_KEY)).toBe('install')
    expect(screen.queryByRole('region', { name: 'Install Pulse' })).not.toBeInTheDocument()
  })
})
