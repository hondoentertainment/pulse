import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { VenueSurgeMuteButton } from '../VenueSurgeMuteButton'

const fetchMutedMock = vi.fn<() => Promise<boolean | null>>()
const saveMutedMock = vi.fn<() => Promise<boolean>>()

vi.mock('@/lib/data/surge-prefs', () => ({
  fetchVenueSurgeMutedFromServer: () => fetchMutedMock(),
  saveVenueSurgeMuted: () => saveMutedMock(),
}))

describe('VenueSurgeMuteButton', () => {
  beforeEach(() => {
    window.localStorage.clear()
    fetchMutedMock.mockReset()
    saveMutedMock.mockReset()
    saveMutedMock.mockResolvedValue(true)
  })

  it('hydrates follows.surge_muted from Supabase on mount', async () => {
    fetchMutedMock.mockResolvedValue(true)

    render(<VenueSurgeMuteButton venueId="venue-1" />)
    expect(screen.getByRole('button')).toHaveTextContent('Mute surge')

    await waitFor(() => {
      expect(screen.getByRole('button')).toHaveTextContent('Unmute surge')
    })
  })
})
