// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const platformMock = vi.hoisted(() => ({
  isNative: vi.fn(() => false),
  geolocation: {
    getCurrentPosition: vi.fn(),
    requestPermission: vi.fn(),
    watchPosition: vi.fn(),
  },
  push: {
    register: vi.fn(),
    unregister: vi.fn(),
    addNotificationActionListener: vi.fn(),
  },
}))

vi.mock('@/lib/platform', () => ({
  Platform: platformMock,
}))

vi.mock('framer-motion', () => {
  const strip = (props: Record<string, unknown>) => {
    const filtered: Record<string, unknown> = {}
    const blocked = new Set([
      'initial', 'animate', 'exit', 'transition', 'whileHover', 'whileTap',
      'whileInView', 'whileDrag', 'drag', 'dragConstraints', 'dragElastic',
      'layout', 'layoutId', 'variants', 'custom', 'onAnimationComplete',
    ])
    for (const [k, v] of Object.entries(props)) {
      if (blocked.has(k)) continue
      if (typeof v === 'function' && !k.startsWith('on')) continue
      filtered[k] = v
    }
    return filtered
  }
  return {
    motion: {
      div: ({ children, ...props }: { children?: React.ReactNode } & Record<string, unknown>) => (
        <div {...strip(props)}>{children}</div>
      ),
      button: ({ children, ...props }: { children?: React.ReactNode } & Record<string, unknown>) => (
        <button {...strip(props)}>{children}</button>
      ),
      span: ({ children, ...props }: { children?: React.ReactNode } & Record<string, unknown>) => (
        <span {...strip(props)}>{children}</span>
      ),
    },
    AnimatePresence: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  }
})

vi.mock('@phosphor-icons/react', () => ({
  Lightning: (p: Record<string, unknown>) => <span data-testid="icon-Lightning" {...p} />,
  MapPin: (p: Record<string, unknown>) => <span data-testid="icon-MapPin" {...p} />,
  Users: (p: Record<string, unknown>) => <span data-testid="icon-Users" {...p} />,
  Fire: (p: Record<string, unknown>) => <span data-testid="icon-Fire" {...p} />,
  Compass: (p: Record<string, unknown>) => <span data-testid="icon-Compass" {...p} />,
  ArrowRight: (p: Record<string, unknown>) => <span data-testid="icon-ArrowRight" {...p} />,
  Check: (p: Record<string, unknown>) => <span data-testid="icon-Check" {...p} />,
  MagnifyingGlass: (p: Record<string, unknown>) => <span data-testid="icon-MagnifyingGlass" {...p} />,
  Crosshair: (p: Record<string, unknown>) => <span data-testid="icon-Crosshair" {...p} />,
}))

import { OnboardingFlow } from '@/components/OnboardingFlow'

describe('OnboardingFlow', () => {
  const originalNotification = globalThis.Notification
  const originalGeolocation = navigator.geolocation

  beforeEach(() => {
    vi.clearAllMocks()
    platformMock.isNative.mockReturnValue(false)
    platformMock.geolocation.getCurrentPosition.mockResolvedValue({
      coords: {
        latitude: 30.2672,
        longitude: -97.7431,
        accuracy: 10,
      },
      timestamp: Date.now(),
    })
    platformMock.push.register.mockResolvedValue({
      token: 'native-push-token',
      platform: 'ios',
      granted: true,
    })
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: vi.fn() },
    })
    Object.defineProperty(globalThis, 'Notification', {
      configurable: true,
      writable: true,
      value: {
        permission: 'default',
        requestPermission: vi.fn().mockResolvedValue('granted'),
      },
    })
  })

  afterEach(() => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: originalGeolocation,
    })
    Object.defineProperty(globalThis, 'Notification', {
      configurable: true,
      writable: true,
      value: originalNotification,
    })
  })

  it('renders welcome step by default', () => {
    render(<OnboardingFlow onComplete={vi.fn()} />)
    expect(screen.getByText(/Welcome to Pulse/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Get Started/i })).toBeInTheDocument()
  })

  it('advances through city, categories, times, permissions, and ready summary', async () => {
    const onComplete = vi.fn()
    render(<OnboardingFlow onComplete={onComplete} />)

    // Welcome -> City
    fireEvent.click(screen.getByRole('button', { name: /Get Started/i }))
    expect(screen.getByText(/Choose your city/i)).toBeInTheDocument()

    // Search and select Austin, TX
    fireEvent.change(screen.getByRole('searchbox', { name: /Search cities/i }), {
      target: { value: 'Austin' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Austin, TX/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Continue/i }))

    // Categories step
    expect(screen.getByText(/What's your scene/i)).toBeInTheDocument()
    const barsBtn = screen.getByRole('button', { name: /Bars & Pubs/i })
    fireEvent.click(barsBtn)
    const continueBtn = screen.getByRole('button', { name: /^Continue/i })
    expect(continueBtn).not.toBeDisabled()
    fireEvent.click(continueBtn)

    // Times step
    expect(screen.getByText(/When do you go out/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Skip/i }))

    // Permissions step — invokes real APIs and shows granted status
    expect(screen.getByText(/Enable permissions/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Location Access/i }))
    await waitFor(() => {
      expect(platformMock.geolocation.getCurrentPosition).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('button', { name: /Location Access/i })).toHaveTextContent(/Granted/i)
    })

    fireEvent.click(screen.getByRole('button', { name: /Notifications/i }))
    await waitFor(() => {
      expect(globalThis.Notification.requestPermission).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('button', { name: /Notifications/i })).toHaveTextContent(/Granted/i)
    })

    fireEvent.click(screen.getByRole('button', { name: /^Continue/i }))

    // Ready step shows populated summary card
    const summary = screen.getByTestId('onboarding-ready-summary')
    expect(summary).toHaveTextContent('Austin, TX')
    expect(summary).toHaveTextContent('Location')
    expect(summary).toHaveTextContent('Notifications')
    expect(summary).toHaveTextContent('Granted')

    fireEvent.click(screen.getByRole('button', { name: /Start Exploring/i }))

    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(onComplete).toHaveBeenCalledWith({
      selectedMarketKey: 'austin',
      favoriteCategories: ['bar'],
      preferredTimes: [],
      enableLocation: true,
      enableNotifications: true,
      locationPermissionStatus: 'granted',
      notificationPermissionStatus: 'granted',
    })
  })

  it('uses geolocation to select nearest city on the city step', async () => {
    const onComplete = vi.fn()
    render(<OnboardingFlow onComplete={onComplete} />)

    fireEvent.click(screen.getByRole('button', { name: /Get Started/i }))
    fireEvent.click(screen.getByRole('button', { name: /Use my location/i }))

    await waitFor(() => {
      expect(platformMock.geolocation.getCurrentPosition).toHaveBeenCalledTimes(1)
      expect(screen.getByText(/Selected nearest city: Austin, TX/i)).toBeInTheDocument()
    })
  })

  it('handles denied permissions gracefully and still lets users finish onboarding', async () => {
    platformMock.geolocation.getCurrentPosition.mockResolvedValue(null)
    Object.defineProperty(globalThis, 'Notification', {
      configurable: true,
      writable: true,
      value: {
        permission: 'denied',
        requestPermission: vi.fn().mockResolvedValue('denied'),
      },
    })

    const onComplete = vi.fn()
    render(<OnboardingFlow onComplete={onComplete} />)

    fireEvent.click(screen.getByRole('button', { name: /Get Started/i }))
    fireEvent.change(screen.getByRole('searchbox', { name: /Search cities/i }), {
      target: { value: 'Chicago' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Chicago, IL/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Continue/i }))

    fireEvent.click(screen.getByRole('button', { name: /Bars & Pubs/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Continue/i }))
    fireEvent.click(screen.getByRole('button', { name: /Skip/i }))

    fireEvent.click(screen.getByRole('button', { name: /Location Access/i }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Location Access/i })).toHaveTextContent(/Denied/i)
    })

    fireEvent.click(screen.getByRole('button', { name: /Notifications/i }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Notifications/i })).toHaveTextContent(/Denied/i)
    })

    fireEvent.click(screen.getByRole('button', { name: /^Continue/i }))

    const summary = screen.getByTestId('onboarding-ready-summary')
    expect(summary).toHaveTextContent('Chicago, IL')
    expect(summary).toHaveTextContent('Denied')

    fireEvent.click(screen.getByRole('button', { name: /Start Exploring/i }))
    expect(onComplete).toHaveBeenCalledWith({
      selectedMarketKey: 'chicago',
      favoriteCategories: ['bar'],
      preferredTimes: [],
      enableLocation: false,
      enableNotifications: false,
      locationPermissionStatus: 'denied',
      notificationPermissionStatus: 'denied',
    })
  })

  it('uses Platform.push.register on native and handles unsupported web notifications', async () => {
    platformMock.isNative.mockReturnValue(true)
    render(<OnboardingFlow onComplete={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: /Get Started/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Continue/i }))
    fireEvent.click(screen.getByRole('button', { name: /Bars & Pubs/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Continue/i }))
    fireEvent.click(screen.getByRole('button', { name: /Skip/i }))

    fireEvent.click(screen.getByRole('button', { name: /Notifications/i }))
    await waitFor(() => {
      expect(platformMock.push.register).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('button', { name: /Notifications/i })).toHaveTextContent(/Granted/i)
    })
  })

  it('shows unsupported feedback when web Notification API is unavailable', async () => {
    Object.defineProperty(globalThis, 'Notification', {
      configurable: true,
      writable: true,
      value: undefined,
    })

    render(<OnboardingFlow onComplete={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: /Get Started/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Continue/i }))
    fireEvent.click(screen.getByRole('button', { name: /Bars & Pubs/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Continue/i }))
    fireEvent.click(screen.getByRole('button', { name: /Skip/i }))

    fireEvent.click(screen.getByRole('button', { name: /Notifications/i }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Notifications/i })).toHaveTextContent(/Unsupported/i)
    })
  })

  it('disables continue on categories step when nothing selected', () => {
    render(<OnboardingFlow onComplete={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /Get Started/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Continue/i }))
    const continueBtn = screen.getByRole('button', { name: /^Continue/i })
    expect(continueBtn).toBeDisabled()
  })

  it('persists selections across steps', () => {
    const onComplete = vi.fn()
    render(<OnboardingFlow onComplete={onComplete} />)

    fireEvent.click(screen.getByRole('button', { name: /Get Started/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Continue/i }))

    // Select 2 categories
    fireEvent.click(screen.getByRole('button', { name: /Bars & Pubs/i }))
    fireEvent.click(screen.getByRole('button', { name: /Nightclubs/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Continue/i }))

    // Select 1 time preference
    fireEvent.click(screen.getByRole('button', { name: /Happy Hour/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Continue/i }))

    // Skip perms
    fireEvent.click(screen.getByRole('button', { name: /^Continue/i }))

    // Ready page shows selected counts
    expect(screen.getByText(/2 venue types selected/i)).toBeInTheDocument()
    expect(screen.getByText(/1 time preference set/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Start Exploring/i }))

    const payload = onComplete.mock.calls[0][0]
    expect(payload.favoriteCategories).toEqual(['bar', 'club'])
    expect(payload.preferredTimes).toEqual(['happy-hour'])
  })

  it('toggling a category twice removes it', () => {
    render(<OnboardingFlow onComplete={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: /Get Started/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Continue/i }))
    const barBtn = screen.getByRole('button', { name: /Bars & Pubs/i })
    fireEvent.click(barBtn)
    fireEvent.click(barBtn)
    expect(screen.getByRole('button', { name: /^Continue/i })).toBeDisabled()
  })

  it('shows "Continue" label on times step when selections exist', () => {
    render(<OnboardingFlow onComplete={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /Get Started/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Continue/i }))
    fireEvent.click(screen.getByRole('button', { name: /Bars & Pubs/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Continue/i }))
    fireEvent.click(screen.getByRole('button', { name: /Late Night/i }))
    expect(screen.getByRole('button', { name: /^Continue/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Skip/i })).not.toBeInTheDocument()
  })
})
