// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppBootstrap } from '@/AppBootstrap'
import { InstallAffordance } from '@/components/InstallAffordance'
import { INSTALL_DISMISS_STORAGE_KEY } from '@/lib/install-affordance'
import { PUSH_NOTIFY_TRIGGER_KEY } from '@/lib/push-notify-affordance'
import {
  getInstallState,
  listenForAppInstalled,
  resetInstallPromptStateForTest,
  showInstallPrompt,
} from '@/lib/pwa'

function dispatchBeforeInstallPrompt(outcome: 'accepted' | 'dismissed') {
  const prompt = vi.fn(async () => undefined)
  const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
    prompt: () => Promise<void>
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
  }
  event.prompt = prompt
  event.userChoice = Promise.resolve({ outcome })
  window.dispatchEvent(event)
  return { event, prompt }
}

describe('PWA install prompt capture & appinstalled lifecycle', () => {
  beforeEach(() => {
    resetInstallPromptStateForTest()
    window.localStorage.removeItem(INSTALL_DISMISS_STORAGE_KEY)
    window.sessionStorage.removeItem(PUSH_NOTIFY_TRIGGER_KEY)
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn().mockReturnValue({ matches: false }),
    })
  })

  afterEach(() => {
    resetInstallPromptStateForTest()
  })

  it('captures beforeinstallprompt at AppBootstrap startup before InstallAffordance mounts', async () => {
    const { rerender } = render(
      <AppBootstrap>
        <div>Shell</div>
      </AppBootstrap>,
    )

    act(() => {
      dispatchBeforeInstallPrompt('accepted')
    })

    expect(getInstallState().canInstall).toBe(true)

    const onInstalled = vi.fn()
    rerender(
      <AppBootstrap>
        <InstallAffordance surface="share" onInstalled={onInstalled} />
      </AppBootstrap>,
    )

    const installBtn = screen.getByRole('button', { name: /Install Pulse/i })
    expect(installBtn).toBeInTheDocument()

    fireEvent.click(installBtn)
    await waitFor(() => {
      expect(onInstalled).toHaveBeenCalledTimes(1)
    })
    expect(getInstallState().isInstalled).toBe(true)
    expect(window.sessionStorage.getItem(PUSH_NOTIFY_TRIGGER_KEY)).toBe('install')
  })

  it('tracks appinstalled event and marks the app installed', () => {
    const onAppInstalled = vi.fn()
    const unsub = listenForAppInstalled(onAppInstalled)

    act(() => {
      dispatchBeforeInstallPrompt('dismissed')
    })
    expect(getInstallState().canInstall).toBe(true)

    act(() => {
      window.dispatchEvent(new Event('appinstalled'))
    })

    expect(onAppInstalled).toHaveBeenCalledTimes(1)
    expect(getInstallState().isInstalled).toBe(true)
    expect(getInstallState().canInstall).toBe(false)
    unsub()
  })

  it('returns false from showInstallPrompt when dismissed without marking installed', async () => {
    render(
      <AppBootstrap>
        <div>Shell</div>
      </AppBootstrap>,
    )

    act(() => {
      dispatchBeforeInstallPrompt('dismissed')
    })

    const accepted = await showInstallPrompt()
    expect(accepted).toBe(false)
    expect(getInstallState().isInstalled).toBe(false)
  })
})
