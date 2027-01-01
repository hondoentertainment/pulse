// @vitest-environment jsdom

import { useState } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { ArrowLeft, Bell, Plus } from '@phosphor-icons/react'

import { IconButton } from '@/components/ui/button'
import { FormFieldRow, NativeSelect } from '@/components/ui/form-field-row'
import { Input } from '@/components/ui/input'
import { SettingRow } from '@/components/ui/setting-row'
import { SubPageHeader } from '@/components/ui/sub-page-header'

import { SettingsPage } from '@/components/SettingsPage'
import { OwnerDashboardPage } from '@/components/OwnerDashboardPage'
import { ModerationQueuePage } from '@/components/ModerationQueuePage'
import { PlaylistsPage } from '@/components/PlaylistsPage'
import { EventsPage } from '@/components/EventsPage'
import { CrewPage } from '@/components/CrewPage'
import { QuickReportSheet } from '@/components/QuickReportSheet'
import { TableBookingSheet } from '@/components/TableBookingSheet'
import { GlobalSearch } from '@/components/GlobalSearch'

import type { User, Venue } from '@/lib/types'
import type { PulsePlaylist } from '@/lib/playlists'

vi.mock('@github/spark/hooks', () => ({
  useKV: <T,>(_key: string, defaultValue: T) => {
    const [val, setVal] = useState<T>(defaultValue)
    return [val, setVal, () => setVal(defaultValue)] as const
  },
}))

vi.mock('@/lib/supabase', () => ({
  hasSupabaseConfig: true,
  supabase: null,
}))

vi.mock('@/lib/data/venue-claims', () => ({
  listMyVenueClaims: vi.fn(async () => [
    {
      id: 'claim-1',
      venueId: 'venue-1',
      userId: 'user-1',
      businessName: 'Pulse Lounge',
      role: 'owner',
      verificationStatus: 'verified',
      status: 'verified',
      submittedAt: '2026-01-01T00:00:00.000Z',
    },
  ]),
}))

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof globalThis.ResizeObserver
  }
  if (typeof window.matchMedia === 'undefined') {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    })
  }
  if (typeof Element.prototype.scrollIntoView === 'undefined') {
    Element.prototype.scrollIntoView = () => {}
  }
})

const testUser: User = {
  id: 'user-1',
  username: 'alex',
  friends: ['user-2'],
  createdAt: '2026-01-01T00:00:00.000Z',
  presenceSettings: {
    enabled: true,
    visibility: 'everyone',
    hideAtSensitiveVenues: true,
  },
}

const testVenue: Venue = {
  id: 'venue-1',
  name: 'Pulse Lounge',
  location: {
    lat: 47.614,
    lng: -122.32,
    address: '123 Pike St, Seattle, WA',
  },
  city: 'Seattle',
  category: 'Nightclub',
  pulseScore: 84,
}

const testPlaylist: PulsePlaylist = {
  id: 'pl-1',
  title: 'Late Night Rooftops',
  description: 'Best rooftop views after midnight',
  mood: 'rooftop',
  createdBy: 'user-1',
  type: 'user',
  pulseIds: [],
  tags: ['rooftop'],
  likes: [],
  published: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

describe('Shared accessible primitives', () => {
  it('IconButton exposes accessible name, hides child icon, and keeps focus-visible ring', () => {
    const onClick = vi.fn()
    render(
      <IconButton aria-label="Go back" onClick={onClick}>
        <ArrowLeft size={20} data-testid="back-icon" />
      </IconButton>
    )

    const button = screen.getByRole('button', { name: 'Go back' })
    expect(button.getAttribute('type')).toBe('button')
    expect(button.className).toContain('focus-visible:ring-[3px]')
    expect(screen.getByTestId('back-icon').getAttribute('aria-hidden')).toBe('true')

    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('SubPageHeader renders semantic h1 and accessible Back IconButton', () => {
    const onBack = vi.fn()
    render(
      <SubPageHeader
        title="Settings"
        subtitle="Manage preferences"
        icon={<Bell size={20} data-testid="header-icon" />}
        onBack={onBack}
        rightSlot={<IconButton aria-label="Add item"><Plus size={16} /></IconButton>}
      />
    )

    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeTruthy()
    expect(screen.getByTestId('header-icon').getAttribute('aria-hidden')).toBe('true')
    const backBtn = screen.getByRole('button', { name: 'Back' })
    fireEvent.click(backBtn)
    expect(onBack).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Add item' })).toBeTruthy()
  })

  it('SettingRow binds Label to Switch via htmlFor/id, links aria-describedby, and toggles on label click', () => {
    const onCheckedChange = vi.fn()
    render(
      <SettingRow
        icon={<Bell size={16} data-testid="row-icon" />}
        label="Friend Pulses"
        description="When friends post new pulses"
        checked={false}
        onCheckedChange={onCheckedChange}
      />
    )

    const switchEl = screen.getByRole('switch', { name: 'Friend Pulses' })
    const labelEl = screen.getByText('Friend Pulses')
    expect(labelEl.getAttribute('for')).toBe(switchEl.id)
    expect(switchEl.id).toBeTruthy()

    const describedBy = switchEl.getAttribute('aria-describedby')
    expect(describedBy).toBeTruthy()
    expect(document.getElementById(describedBy!)?.textContent).toBe('When friends post new pulses')
    expect(screen.getByTestId('row-icon').getAttribute('aria-hidden')).toBe('true')

    fireEvent.click(labelEl)
    expect(onCheckedChange).toHaveBeenCalledWith(true)
  })

  it('FormFieldRow binds Label to Input and NativeSelect and supports srOnlyLabel', () => {
    render(
      <div>
        <FormFieldRow label="Event title" description="Shown on venue page">
          <Input placeholder="Enter title" />
        </FormFieldRow>
        <FormFieldRow label="Filter status" srOnlyLabel>
          <NativeSelect defaultValue="all">
            <option value="all">All</option>
            <option value="pending">Pending</option>
          </NativeSelect>
        </FormFieldRow>
      </div>
    )

    const input = screen.getByLabelText('Event title')
    expect(input.id).toBeTruthy()
    const descId = input.getAttribute('aria-describedby')
    expect(descId).toBeTruthy()
    expect(document.getElementById(descId!)?.textContent).toBe('Shown on venue page')

    const select = screen.getByRole('combobox', { name: 'Filter status' })
    expect(select.className).toContain('focus-visible:ring-[3px]')
    const srLabel = screen.getByText('Filter status')
    expect(srLabel.className).toContain('sr-only')
  })
})

describe('Migrated sub-pages and sheets accessibility', () => {
  it('SettingsPage exposes Back button and 8 labeled switches with label-click toggling', () => {
    const onBack = vi.fn()
    const onUpdateUser = vi.fn()
    render(
      <SettingsPage
        currentUser={testUser}
        onBack={onBack}
        onUpdateUser={onUpdateUser}
      />
    )

    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalledTimes(1)

    const expectedSwitches = [
      'Friend Pulses',
      'Friends Nearby',
      'Trending Venues',
      'Pulse Reactions',
      'Weekly Digest',
      'Show Presence',
      'Hide at Sensitive Venues',
      'Distance Units',
    ]

    for (const name of expectedSwitches) {
      const sw = screen.getByRole('switch', { name })
      expect(sw.id).toBeTruthy()
      const descId = sw.getAttribute('aria-describedby')
      expect(descId).toBeTruthy()
      expect(document.getElementById(descId!)).toBeTruthy()
    }

    fireEvent.click(screen.getByText('Show Presence'))
    expect(onUpdateUser).toHaveBeenCalledTimes(1)
  })

  it('OwnerDashboardPage exposes Back button, Managed Venue select, and Event inputs by label', async () => {
    const onBack = vi.fn()
    render(
      <MemoryRouter>
        <OwnerDashboardPage
          currentUser={testUser}
          venues={[testVenue]}
          pulses={[]}
          onBack={onBack}
        />
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Managed Venue' })).toBeTruthy()
    })

    expect(screen.getByRole('heading', { level: 1, name: 'Venue Operator' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalledTimes(1)

    expect(screen.getByLabelText('Managed Venue')).toBeTruthy()
    expect(screen.getByLabelText('Event title')).toBeTruthy()
    expect(screen.getByLabelText('Start time')).toBeTruthy()
  })

  it('ModerationQueuePage exposes Back button and programmatically labeled filter controls', () => {
    const onBack = vi.fn()
    render(
      <ModerationQueuePage
        reports={[]}
        onBack={onBack}
        onUpdateReports={vi.fn()}
      />
    )

    expect(screen.getByRole('heading', { level: 1, name: 'Moderation Queue' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalledTimes(1)

    expect(screen.getByRole('combobox', { name: 'Filter by status' })).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Filter by reason' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Search reports' })).toBeTruthy()
  })

  it('PlaylistsPage exposes Back button, labeled create inputs with focus-visible rings, and labeled card icon buttons', () => {
    const onBack = vi.fn()
    render(
      <PlaylistsPage
        currentUser={testUser}
        playlists={[testPlaylist]}
        pulses={[]}
        venues={[testVenue]}
        onBack={onBack}
        onPlaylistsUpdate={vi.fn()}
      />
    )

    expect(screen.getByRole('heading', { level: 1, name: 'Playlists & Mood Boards' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalledTimes(1)

    // Share and Like icon-only buttons have accessible names
    expect(screen.getAllByRole('button', { name: 'Share Late Night Rooftops' }).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: 'Like Late Night Rooftops' }).length).toBeGreaterThan(0)

    // Open create form
    fireEvent.click(screen.getByRole('button', { name: 'New' }))
    const nameInput = screen.getByLabelText('Playlist name')
    const descInput = screen.getByLabelText('Description (optional)')
    expect(nameInput.className).toContain('focus-visible:ring-[3px]')
    expect(descInput.className).toContain('focus-visible:ring-[3px]')
  })

  it('EventsPage exposes Back button and semantic heading', () => {
    const onBack = vi.fn()
    render(
      <EventsPage
        venues={[testVenue]}
        events={[]}
        currentUserId={testUser.id}
        onBack={onBack}
        onEventUpdate={vi.fn()}
        onVenueClick={vi.fn()}
      />
    )

    expect(screen.getByRole('heading', { level: 1, name: 'Events' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('CrewPage exposes Back button, Create crew toggle, and labeled Crew name input', () => {
    const onBack = vi.fn()
    render(
      <CrewPage
        currentUser={testUser}
        allUsers={[testUser]}
        crews={[]}
        crewCheckIns={[]}
        venues={[testVenue]}
        onBack={onBack}
        onCrewsUpdate={vi.fn()}
        onCheckInsUpdate={vi.fn()}
      />
    )

    expect(screen.getByRole('heading', { level: 1, name: 'Crews' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalledTimes(1)

    const createBtn = screen.getByRole('button', { name: 'Create crew' })
    fireEvent.click(createBtn)
    expect(screen.getByLabelText('Crew name')).toBeTruthy()
  })

  it('QuickReportSheet binds Free entry switch and cover/music inputs to labels', () => {
    const { unmount } = render(
      <QuickReportSheet
        open={true}
        onClose={vi.fn()}
        venueName="Pulse Lounge"
        onSubmitWaitTime={vi.fn()}
        onSubmitCoverCharge={vi.fn()}
        onSubmitMusicGenre={vi.fn()}
        onSubmitCrowdLevel={vi.fn()}
        onSubmitDressCode={vi.fn()}
        onSubmitNowPlaying={vi.fn()}
      />
    )

    fireEvent.click(screen.getByText('Cover'))
    const freeSwitch = screen.getByRole('switch', { name: 'Free entry' })
    expect(freeSwitch.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByLabelText('Amount ($)')).toBeTruthy()
    expect(screen.getByLabelText('Note (optional)')).toBeTruthy()

    // Clicking the Free entry label toggles the switch
    fireEvent.click(screen.getByText('Free entry'))
    expect(freeSwitch.getAttribute('aria-checked')).toBe('true')

    unmount()

    render(
      <QuickReportSheet
        open={true}
        onClose={vi.fn()}
        venueName="Pulse Lounge"
        onSubmitWaitTime={vi.fn()}
        onSubmitCoverCharge={vi.fn()}
        onSubmitMusicGenre={vi.fn()}
        onSubmitCrowdLevel={vi.fn()}
        onSubmitDressCode={vi.fn()}
        onSubmitNowPlaying={vi.fn()}
      />
    )
    fireEvent.click(screen.getByText('Music'))
    expect(screen.getByLabelText('Track name')).toBeTruthy()
    expect(screen.getByLabelText('Artist')).toBeTruthy()
  })

  it('TableBookingSheet exposes Decrease and Increase party size stepper buttons', () => {
    render(
      <TableBookingSheet
        open={true}
        onOpenChange={vi.fn()}
        venue={testVenue}
        userId={testUser.id}
        existingReservations={[]}
        onBook={vi.fn()}
      />
    )

    const decreaseBtn = screen.getByRole('button', { name: 'Decrease party size' })
    const increaseBtn = screen.getByRole('button', { name: 'Increase party size' })
    expect(decreaseBtn).toBeTruthy()
    expect(increaseBtn).toBeTruthy()

    fireEvent.click(increaseBtn)
    expect(screen.getByText('5')).toBeTruthy()
    fireEvent.click(decreaseBtn)
    expect(screen.getByText('4')).toBeTruthy()
  })

  it('GlobalSearch exposes labeled search input and Clear search icon button', () => {
    render(
      <GlobalSearch
        open={true}
        onClose={vi.fn()}
        venues={[testVenue]}
        onSelectVenue={vi.fn()}
        onSelectCity={vi.fn()}
      />
    )

    const searchInput = screen.getByRole('textbox', { name: 'Search venues, cities, categories' })
    expect(searchInput).toBeTruthy()

    fireEvent.change(searchInput, { target: { value: 'Pulse' } })
    const clearBtn = screen.getByRole('button', { name: 'Clear search' })
    fireEvent.click(clearBtn)
    expect((searchInput as HTMLInputElement).value).toBe('')
  })
})
