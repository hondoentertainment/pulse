import { House, MapTrifold, Plus, UsersThree, UserCircle } from '@phosphor-icons/react';

export type TabId = 'trending' | 'discover' | 'map' | 'notifications' | 'profile';

interface BottomNavProps {
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
  onPost?: () => void;
  unreadNotifications?: number;
}

export function BottomNav({
  activeTab,
  onTabChange,
  onPost,
  unreadNotifications = 0,
}: BottomNavProps) {
  const tabs = [
    { id: 'trending' as const, label: 'Tonight', Icon: House },
    { id: 'map' as const, label: 'Map', Icon: MapTrifold },
    { id: 'discover' as const, label: 'Pulse', Icon: Plus },
    {
      id: 'notifications' as const,
      label: 'Friends',
      Icon: UsersThree,
      badge: unreadNotifications,
    },
    { id: 'profile' as const, label: 'Profile', Icon: UserCircle },
  ];

  return (
    <nav
      aria-label="Primary"
      className="fixed bottom-0 left-0 right-0 z-50 bg-background pl-[max(20px,env(safe-area-inset-left,0px))] pr-[max(20px,env(safe-area-inset-right,0px))] pb-[max(12px,env(safe-area-inset-bottom,0px))] pt-2"
    >
      <div className="mx-auto flex h-14 max-w-lg items-center justify-center rounded-2xl border-t border-border bg-[#0f0f12]">
        {tabs.map(tab => {
          const isActive = activeTab === tab.id && tab.id !== 'discover';

          return (
            <button
              key={tab.id}
              type="button"
              data-testid={`tab-${tab.label}`}
              onClick={() => (tab.id === 'discover' && onPost ? onPost() : onTabChange(tab.id))}
              aria-label={
                tab.id === 'discover'
                  ? 'Create Pulse'
                  : tab.label + (tab.badge ? ', ' + tab.badge + ' unread' : '')
              }
              aria-current={isActive ? 'page' : undefined}
              className="relative flex h-full min-h-11 w-[70px] touch-manipulation flex-col items-center justify-center gap-1"
            >
              <span className="relative">
                <tab.Icon
                  size={24}
                  weight={isActive ? 'fill' : 'regular'}
                  className={
                    tab.id === 'discover'
                      ? 'rounded-full bg-primary text-primary-foreground'
                      : isActive
                        ? 'text-primary'
                        : 'text-muted-foreground'
                  }
                />
                {tab.badge !== undefined && tab.badge > 0 && (
                  <span className="absolute -top-2 -right-3 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
                    {tab.badge > 9 ? '9+' : tab.badge}
                  </span>
                )}
              </span>
              <span
                className={`text-xs leading-none ${
                  isActive ? 'font-semibold text-foreground' : 'font-normal text-muted-foreground'
                }`}
              >
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
