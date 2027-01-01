// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  setAnalyticsAdapter,
  type TrackedEvent,
} from '@/lib/observability/analytics'
import { resetFunnelSessionForTests } from '@/lib/funnel-events'
import { listenForInstallPrompt, showInstallPrompt } from '@/lib/pwa'
import { ShareSheet } from '@/components/ShareSheet'
import type { ShareCard } from '@/lib/sharing'

vi.mock('@phosphor-icons/react', () => ({
  ShareNetwork: () => <span />,
  Link: () => <span />,
  ChatCircle: () => <span />,
  InstagramLogo: () => <span />,
  Check: () => <span />,
}))

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}))

vi.mock('@/lib/platform', () => ({
  isNative: () => false,
  Platform: {
    share: vi.fn(),
  },
}))

vi.mock('@/components/ui/sheet', () => ({
  Sheet: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div>{children}</div> : null,
  SheetContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SheetHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SheetTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
}))

describe('growth funnel instrumentation', () => {
  const captured: TrackedEvent[] = []

  beforeEach(() => {
    captured.length = 0
    resetFunnelSessionForTests()
    setAnalyticsAdapter({
      name: 'test',
      track(event) {
        captured.push(event)
      },
    })
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    })
  })

  it('emits share_completed once when copying link in ShareSheet', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const card: ShareCard = {
      title: 'Neumos',
      description: 'Live music · Seattle',
      imageText: 'Neumos',
      energyLabel: 'Buzzing',
      energyColor: '#FF9800',
      score: 78,
      url: 'https://pulse.app/api/share/venue?venueId=neumos',
      contentType: 'venue',
      venueId: 'neumos',
    }

    render(<ShareSheet open onOpenChange={vi.fn()} card={card} />)
    fireEvent.click(screen.getByRole('button', { name: /Copy Link/i }))

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1)
    })

    const shareEvents = captured.filter((event) => event.name === 'share_completed')
    expect(shareEvents).toHaveLength(1)
    expect(shareEvents[0].props).toEqual(
      expect.objectContaining({
        method: 'clipboard',
        contentType: 'venue',
        venueId: 'neumos',
        sessionId: expect.any(String),
      }),
    )
  })

  it('emits share_completed once when native share succeeds in ShareSheet', async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: share,
    })

    const card: ShareCard = {
      title: 'Alice at Neumos',
      description: 'Packed dance floor',
      imageText: 'Neumos',
      energyLabel: 'Electric',
      energyColor: '#E040FB',
      score: 92,
      url: 'https://pulse.app/api/share/venue?venueId=neumos',
      contentType: 'pulse',
      venueId: 'neumos',
      pulseId: 'pulse-123',
    }

    render(<ShareSheet open onOpenChange={vi.fn()} card={card} />)
    fireEvent.click(screen.getByRole('button', { name: /^Share$/i }))

    await waitFor(() => {
      expect(share).toHaveBeenCalledTimes(1)
    })

    const shareEvents = captured.filter((event) => event.name === 'share_completed')
    expect(shareEvents).toHaveLength(1)
    expect(shareEvents[0].props).toEqual(
      expect.objectContaining({
        method: 'native',
        contentType: 'pulse',
        venueId: 'neumos',
        pulseId: 'pulse-123',
        sessionId: expect.any(String),
      }),
    )
  })

  it('emits install_completed once when showInstallPrompt is accepted and not when dismissed', async () => {
    const onAvailable = vi.fn()
    const cleanup = listenForInstallPrompt(onAvailable)

    const acceptedEvent = new Event('beforeinstallprompt') as Event & {
      prompt: () => Promise<void>
      userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
    }
    acceptedEvent.prompt = vi.fn().mockResolvedValue(undefined)
    acceptedEvent.userChoice = Promise.resolve({ outcome: 'accepted' })

    window.dispatchEvent(acceptedEvent)
    expect(onAvailable).toHaveBeenCalledTimes(1)

    const accepted = await showInstallPrompt()
    expect(accepted).toBe(true)
    const completedEvents = captured.filter((event) => event.name === 'install_completed')
    expect(completedEvents).toHaveLength(1)
    expect(completedEvents[0].props).toEqual(
      expect.objectContaining({
        outcome: 'accepted',
        sessionId: expect.any(String),
      }),
    )

    const dismissedEvent = new Event('beforeinstallprompt') as Event & {
      prompt: () => Promise<void>
      userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
    }
    dismissedEvent.prompt = vi.fn().mockResolvedValue(undefined)
    dismissedEvent.userChoice = Promise.resolve({ outcome: 'dismissed' })
    window.dispatchEvent(dismissedEvent)

    const dismissed = await showInstallPrompt()
    expect(dismissed).toBe(false)
    expect(captured.filter((event) => event.name === 'install_completed')).toHaveLength(1)

    cleanup()
  })
})
