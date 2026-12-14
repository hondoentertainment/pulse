// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MapVenueDock } from '@/components/MapVenueDock'
import type { Venue } from '@/lib/types'

function venue(): Venue {
  return {
    id: 'sf-chapel',
    name: 'The Chapel',
    location: { lat: 37.76, lng: -122.42, address: '777 Valencia St' },
    pulseScore: 12,
    category: 'Music Venue',
    neighborhood: 'Mission',
  }
}

describe('MapVenueDock', () => {
  it('opens the venue and keeps I’m here as a separate 44px action', () => {
    const onView = vi.fn()
    const onImHere = vi.fn()
    render(
      <MapVenueDock
        venue={venue()}
        energyLabel="Dead"
        chips={[{ id: 'freshness', label: 'No pulses yet', tone: 'soft' }]}
        onView={onView}
        onImHere={onImHere}
      />,
    )

    expect(screen.getByRole('region', { name: /Selected venue, The Chapel/i })).toBeInTheDocument()
    expect(screen.getByText('No pulses yet')).toBeInTheDocument()

    const view = screen.getByRole('button', { name: 'View The Chapel' })
    const here = screen.getByRole('button', { name: 'I’m here at The Chapel' })
    expect(view.className).toContain('min-h-11')
    expect(here.className).toContain('min-h-11')

    fireEvent.click(view)
    expect(onView).toHaveBeenCalledTimes(1)
    expect(onImHere).not.toHaveBeenCalled()

    fireEvent.click(here)
    expect(onImHere).toHaveBeenCalledTimes(1)
  })
})
