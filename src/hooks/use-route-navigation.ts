import { useNavigate, useLocation } from 'react-router-dom'
import { useCallback } from 'react'
import type { TabId } from '@/components/BottomNav'
import type { SubPage } from '@/hooks/use-ui-state'
import type { Venue } from '@/lib/types'

const TAB_TO_PATH: Record<TabId, string> = {
  map: '/map',
  trending: '/trending',
  discover: '/discover',
  notifications: '/notifications',
  profile: '/profile',
}

const SUBPAGE_TO_PATH: Record<NonNullable<SubPage>, string> = {
  events: '/events',
  crews: '/crews',
  achievements: '/achievements',
  insights: '/insights',
  neighborhoods: '/neighborhoods',
  playlists: '/playlists',
  settings: '/settings',
  integrations: '/integrations',
  moderation: '/moderation',
  challenges: '/challenges',
  'my-tickets': '/my-tickets',
  'owner-dashboard': '/owner',
  'night-planner': '/night-planner',
}

const PATH_TO_TAB: Record<string, TabId> = {
  '/': 'trending',
  '/map': 'map',
  '/trending': 'trending',
  '/discover': 'discover',
  '/notifications': 'notifications',
  '/profile': 'profile',
}

// Inverse of SUBPAGE_TO_PATH, derived so the two never drift.
const PATH_TO_SUBPAGE = Object.fromEntries(
  Object.entries(SUBPAGE_TO_PATH).map(([page, path]) => [path, page as NonNullable<SubPage>]),
) as Record<string, NonNullable<SubPage>>

/** Derive the active tab ID from the current URL pathname */
export function deriveActiveTab(pathname: string): TabId {
  if (PATH_TO_TAB[pathname]) return PATH_TO_TAB[pathname]
  // Default to map for sub-pages and unknown paths
  return 'map'
}

/**
 * Derive the sub-page key from the current URL pathname, or null when the
 * path isn't a sub-page route (a main tab, a venue page, etc.).
 */
export function deriveSubPage(pathname: string): NonNullable<SubPage> | null {
  return PATH_TO_SUBPAGE[pathname] ?? null
}

/** True when the pathname maps to a main tab route. */
export function isTabPath(pathname: string): boolean {
  return pathname in PATH_TO_TAB
}

/**
 * Returns true when React Router has in-app history behind the current entry.
 * Uses `window.history.state.idx` in BrowserRouter and falls back to checking
 * `location.key !== 'default'` when history state idx is unavailable (e.g. MemoryRouter).
 */
export function hasInAppHistory(
  locationKey: string,
  historyIdx: unknown = typeof window !== 'undefined' ? window.history.state?.idx : undefined,
): boolean {
  if (typeof historyIdx === 'number') {
    return historyIdx > 0
  }
  return locationKey !== 'default'
}

export function useRouteNavigation() {
  const navigate = useNavigate()
  const location = useLocation()

  const activeTab = deriveActiveTab(location.pathname)

  const navigateToTab = useCallback(
    (tab: TabId) => {
      navigate(TAB_TO_PATH[tab])
    },
    [navigate],
  )

  const navigateToSubPage = useCallback(
    (page: NonNullable<SubPage>) => {
      const path = SUBPAGE_TO_PATH[page]
      if (path) navigate(path)
    },
    [navigate],
  )

  const navigateToVenue = useCallback(
    (venue: Venue) => {
      navigate(`/venue/${venue.id}`)
    },
    [navigate],
  )

  const navigateBack = useCallback(
    (fallbackPath = '/discover') => {
      if (hasInAppHistory(location.key)) {
        navigate(-1)
        return
      }
      navigate(fallbackPath, { replace: true })
    },
    [location.key, navigate],
  )

  return {
    activeTab,
    navigateToTab,
    navigateToSubPage,
    navigateToVenue,
    navigateBack,
    navigate,
    location,
  }
}
