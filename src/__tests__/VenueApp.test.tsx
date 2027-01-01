// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const mountCounts = vi.hoisted(() => ({
  appBootstrap: 0,
  toaster: 0,
}))

vi.mock('@/AppBootstrap', () => ({
  AppBootstrap: ({ children }: { children: React.ReactNode }) => {
    mountCounts.appBootstrap += 1
    return <div data-testid="app-bootstrap">{children}</div>
  },
}))

vi.mock('sonner', () => ({
  Toaster: () => {
    mountCounts.toaster += 1
    return <div data-testid="toaster" />
  },
}))

vi.mock('@/AppProviders', () => ({
  AppProviders: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="app-providers">{children}</div>
  ),
}))

vi.mock('@/AppRoutes', () => ({
  AppRoutes: () => <div data-testid="app-routes">Routes</div>,
}))

import VenueApp from '@/VenueApp'

describe('VenueApp', () => {
  it('does not mount duplicate AppBootstrap or Toaster wrappers', () => {
    mountCounts.appBootstrap = 0
    mountCounts.toaster = 0

    render(<VenueApp />)

    expect(screen.getByTestId('app-providers')).toBeInTheDocument()
    expect(screen.getByTestId('app-routes')).toBeInTheDocument()
    expect(mountCounts.appBootstrap).toBe(0)
    expect(mountCounts.toaster).toBe(0)
  })
})
