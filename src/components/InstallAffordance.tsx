import { useCallback, useEffect, useRef, useState } from 'react'
import {
  INSTALL_AFFORDANCE_COPY,
  dismissInstallAffordance,
  installAffordancePath,
  isInstallAffordanceDismissed,
  shouldShowInstallAffordance,
  shouldShowInstallOnSurface,
} from '@/lib/install-affordance'
import {
  getInstallState,
  listenForInstallPrompt,
  showInstallPrompt,
} from '@/lib/pwa'
import { offerPushNotifyAfter } from '@/lib/push-notify-affordance'

interface InstallAffordanceProps {
  onInstalled?: () => void
  surface?: 'tonight' | 'capitol-hill' | 'share' | 'map' | 'other'
}

export function InstallAffordance({ onInstalled, surface }: InstallAffordanceProps = {}) {
  const [visible, setVisible] = useState(false)
  const [path, setPath] = useState<'prompt' | 'ios' | 'menu'>('menu')
  const [installing, setInstalling] = useState(false)
  const installedHandledRef = useRef(false)
  const sawUninstalledRef = useRef(false)
  const onInstalledRef = useRef(onInstalled)
  onInstalledRef.current = onInstalled

  const hide = useCallback(() => {
    dismissInstallAffordance()
    setVisible(false)
  }, [])

  const completeInstall = useCallback(() => {
    if (installedHandledRef.current) return
    installedHandledRef.current = true
    offerPushNotifyAfter('install')
    onInstalledRef.current?.()
    hide()
  }, [hide])

  const refresh = useCallback(() => {
    const dismissed = isInstallAffordanceDismissed()
    const state = getInstallState()
    if (state.isInstalled) {
      if (sawUninstalledRef.current) {
        completeInstall()
        return
      }
      setVisible(false)
      return
    }
    sawUninstalledRef.current = true
    setPath(installAffordancePath(state))
    setVisible(surface
      ? shouldShowInstallOnSurface({ ...state, dismissed, surface })
      : shouldShowInstallAffordance({ ...state, dismissed }))
  }, [completeInstall, surface])

  useEffect(() => {
    refresh()
    return listenForInstallPrompt(refresh)
  }, [refresh])

  if (!visible) return null

  const handleInstallClick = async () => {
    if (installing) return
    setInstalling(true)
    try {
      const accepted = await showInstallPrompt()
      if (accepted) {
        completeInstall()
      } else {
        // Keep retryable when dismissed: do NOT write pulse_install_affordance_v1,
        // do NOT offer push notifications, and do NOT call onInstalled.
        refresh()
      }
    } finally {
      setInstalling(false)
    }
  }

  const hint = path === 'ios'
    ? INSTALL_AFFORDANCE_COPY.iosHint
    : path === 'menu'
      ? INSTALL_AFFORDANCE_COPY.menuHint
      : INSTALL_AFFORDANCE_COPY.body

  return (
    <section className="rounded-xl border border-border bg-card p-3.5" aria-label="Install Pulse">
      <h2 className="text-sm font-semibold text-foreground">{INSTALL_AFFORDANCE_COPY.headline}</h2>
      <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      <div className="mt-3 flex gap-2">
        {path === 'prompt' && (
          <button
            type="button"
            disabled={installing}
            className="h-10 flex-1 rounded-full bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-70"
            onClick={() => {
              void handleInstallClick()
            }}
          >
            {INSTALL_AFFORDANCE_COPY.cta}
          </button>
        )}
        <button
          type="button"
          className="h-10 rounded-full bg-muted px-3 text-sm font-semibold text-foreground"
          onClick={hide}
        >
          Not now
        </button>
      </div>
    </section>
  )
}
