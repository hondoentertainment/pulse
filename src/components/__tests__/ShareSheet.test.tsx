// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ShareSheet } from '@/components/ShareSheet'
import type { ShareCard } from '@/lib/sharing'

const toastSuccess = vi.fn()
const toastError = vi.fn()
const toastInfo = vi.fn()

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: (...args: unknown[]) => toastError(...args),
    info: (...args: unknown[]) => toastInfo(...args),
  },
}))

const card: ShareCard = {
  title: 'Neumos',
  description: 'Music Venue · Seattle · Electric · 90/100',
  imageText: 'Neumos\nElectric · 90/100',
  energyLabel: 'Electric',
  energyColor: '#E040FB',
  score: 90,
  url: 'https://pulse-chi-nine.vercel.app/api/share/venue?venueId=v1',
}

describe('ShareSheet', () => {
  const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined)

  beforeEach(() => {
    toastSuccess.mockReset()
    toastError.mockReset()
    toastInfo.mockReset()
    writeText.mockReset()
    writeText.mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: undefined,
    })
  })

  it('renders Message as a real sms: link with the share payload instead of a fake toast', () => {
    const onOpenChange = vi.fn()
    render(<ShareSheet open onOpenChange={onOpenChange} card={card} />)

    const msgLink = screen.getByRole('link', { name: /Message/i })
    expect(msgLink).toHaveAttribute('href', expect.stringMatching(/^sms:\?&body=/))
    expect(decodeURIComponent(msgLink.getAttribute('href') ?? '')).toContain(card.url)
    fireEvent.click(msgLink)
    expect(toastInfo).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('uses clipboard fallback for Story when navigator.share is unavailable', async () => {
    const onOpenChange = vi.fn()
    render(<ShareSheet open onOpenChange={onOpenChange} card={card} />)

    fireEvent.click(screen.getByRole('button', { name: /Story/i }))
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1)
    })
    expect(writeText.mock.calls[0][0]).toContain('Neumos')
    expect(writeText.mock.calls[0][0]).toContain(card.url)
    expect(toastSuccess).toHaveBeenCalledWith('Story text copied!')
    expect(toastInfo).not.toHaveBeenCalled()
  })

  it('uses native Web Share for Story when available', async () => {
    const share = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: share,
    })
    const onOpenChange = vi.fn()
    render(<ShareSheet open onOpenChange={onOpenChange} card={card} />)

    fireEvent.click(screen.getByRole('button', { name: /Story/i }))
    await waitFor(() => {
      expect(share).toHaveBeenCalledWith(expect.objectContaining({
        title: card.title,
        url: card.url,
      }))
    })
    expect(writeText).not.toHaveBeenCalled()
  })
})
