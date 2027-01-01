// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COAST_CITIES } from '@/lib/coast-cities'

const platformMock = vi.hoisted(() => ({
  isNative: vi.fn(() => false),
  geolocation: {
    getCurrentPosition: vi.fn(),
  },
}))

vi.mock('@/lib/platform', () => ({
  Platform: platformMock,
}))

import { CoastCitySwitcher } from '@/components/CoastCitySwitcher'

describe('CoastCitySwitcher', () => {
  const originalGeolocation = navigator.geolocation

  beforeEach(() => {
    vi.clearAllMocks()
    platformMock.isNative.mockReturnValue(false)
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: vi.fn() },
    })
  })

  afterEach(() => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: originalGeolocation,
    })
  })

  it('preserves data-testid and filters 50 cities by city name and state abbreviation', () => {
    const onChange = vi.fn()
    render(
      <CoastCitySwitcher value="seattle" cities={[...COAST_CITIES]} onChange={onChange} />,
    )

    const trigger = screen.getByTestId('coast-city-switcher')
    expect(trigger).toHaveAttribute('aria-label', 'Explore city')
    expect(trigger).toHaveTextContent('Seattle, WA')

    fireEvent.click(trigger)
    expect(screen.getAllByRole('option')).toHaveLength(50)

    const search = screen.getByRole('searchbox', { name: /Search cities/i })
    fireEvent.change(search, { target: { value: 'Mia' } })
    expect(screen.getByRole('option', { name: /Miami, FL/i })).toBeInTheDocument()

    fireEvent.change(search, { target: { value: 'TX' } })
    expect(screen.getByRole('option', { name: /Austin, TX/i })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('option', { name: /Austin, TX/i }))
    expect(onChange).toHaveBeenCalledWith('austin')
  })

  it('supports keyboard navigation with ArrowDown and Enter', () => {
    const onChange = vi.fn()
    render(
      <CoastCitySwitcher value="seattle" cities={[...COAST_CITIES]} onChange={onChange} />,
    )

    fireEvent.click(screen.getByTestId('coast-city-switcher'))
    const search = screen.getByRole('searchbox', { name: /Search cities/i })
    fireEvent.change(search, { target: { value: 'San' } })
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    fireEvent.keyDown(search, { key: 'Enter' })

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(['san-antonio', 'san-diego', 'san-jose', 'san-francisco']).toContain(
      onChange.mock.calls[0][0],
    )
  })

  it('selects nearest city via geolocation and handles denied geolocation gracefully', async () => {
    platformMock.geolocation.getCurrentPosition.mockResolvedValueOnce({
      coords: { latitude: 25.762, longitude: -80.192 },
      timestamp: Date.now(),
    })

    const onChange = vi.fn()
    render(
      <CoastCitySwitcher value="austin" cities={[...COAST_CITIES]} onChange={onChange} />,
    )

    fireEvent.click(screen.getByTestId('coast-city-switcher'))
    fireEvent.click(screen.getByRole('button', { name: /Use nearest city/i }))

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith('miami')
    })

    platformMock.geolocation.getCurrentPosition.mockResolvedValueOnce(null)
    fireEvent.click(screen.getByTestId('coast-city-switcher'))
    fireEvent.click(screen.getByRole('button', { name: /Use nearest city/i }))

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Couldn't detect your location/i)
    })
  })
})
