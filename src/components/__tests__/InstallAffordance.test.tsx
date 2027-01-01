// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { InstallAffordance } from '@/components/InstallAffordance'
import { INSTALL_DISMISS_STORAGE_KEY } from '@/lib/install-affordance'
import { setAnalyticsAdapter, type TrackedEvent } from '@/lib/observability/analytics'

vi.mock('@/lib/pwa', () => ({
  getInstallState: () => ({
    canInstall: false,
    isInstalled: false,
    platform: 'desktop' as const,
  }),
  listenForInstallPrompt: () => () => undefined,
  showInstallPrompt: vi.fn(),
}))

describe('InstallAffordance', () => {
  const captured: TrackedEvent[] = []

  beforeEach(() => {
    captured.length = 0
    setAnalyticsAdapter({
      name: 'test',
      track(event) {
        captured.push(event)
      },
    })
  })

  it('shows a non-blocking install path on desktop without beforeinstallprompt and emits install_prompt_shown once', () => {
    window.localStorage.removeItem(INSTALL_DISMISS_STORAGE_KEY)
    render(<InstallAffordance surface="tonight" />)
    expect(screen.getByRole('region', { name: 'Install Pulse' })).toBeInTheDocument()
    expect(screen.getByText(/browser menu/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Not now' })).toBeInTheDocument()
    const shownEvents = captured.filter((event) => event.name === 'install_prompt_shown')
    expect(shownEvents).toHaveLength(1)
    expect(shownEvents[0].props).toEqual(
      expect.objectContaining({
        path: 'menu',
        platform: 'desktop',
        surface: 'tonight',
        sessionId: expect.any(String),
      }),
    )
  })

  it('dismisses locally and does not nag again', () => {
    window.localStorage.removeItem(INSTALL_DISMISS_STORAGE_KEY)
    const { rerender } = render(<InstallAffordance />)
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    expect(window.localStorage.getItem(INSTALL_DISMISS_STORAGE_KEY)).toBe('1')
    rerender(<InstallAffordance />)
    expect(screen.queryByRole('region', { name: 'Install Pulse' })).not.toBeInTheDocument()
  })
})
