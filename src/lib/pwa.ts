/**
 * PWA & Platform Expansion
 *
 * Service worker registration, install prompt management,
 * push notification helpers, and camera/media picker integration.
 */
import { getPlatformName, isNative } from './platform/detect'

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export interface InstallPromptState {
  canInstall: boolean
  isInstalled: boolean
  platform: 'ios' | 'android' | 'desktop' | 'unknown'
}

let deferredPrompt: BeforeInstallPromptEvent | null = null
let appInstalled = false
let windowListenersAttached = false
const promptSubscribers = new Set<() => void>()
const installedSubscribers = new Set<() => void>()

function handleBeforeInstallPrompt(e: Event): void {
  e.preventDefault()
  deferredPrompt = e as BeforeInstallPromptEvent
  for (const cb of promptSubscribers) cb()
}

function handleAppInstalled(): void {
  appInstalled = true
  deferredPrompt = null
  for (const cb of installedSubscribers) cb()
  for (const cb of promptSubscribers) cb()
}

function attachWindowInstallListeners(): void {
  if (typeof window === 'undefined' || windowListenersAttached) return
  window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
  window.addEventListener('appinstalled', handleAppInstalled)
  windowListenersAttached = true
}

function detachWindowInstallListenersIfIdle(): void {
  if (typeof window === 'undefined' || !windowListenersAttached) return
  if (promptSubscribers.size > 0 || installedSubscribers.size > 0) return
  window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
  window.removeEventListener('appinstalled', handleAppInstalled)
  windowListenersAttached = false
}

/**
 * Reset module-level install prompt state (for unit tests).
 */
export function resetInstallPromptStateForTest(): void {
  deferredPrompt = null
  appInstalled = false
  promptSubscribers.clear()
  installedSubscribers.clear()
  if (typeof window !== 'undefined' && windowListenersAttached) {
    window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
    window.removeEventListener('appinstalled', handleAppInstalled)
  }
  windowListenersAttached = false
}

/**
 * Register the service worker.
 */
export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null

  try {
    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' })
    return registration
  } catch {
    return null
  }
}

/**
 * Listen for the beforeinstallprompt (and appinstalled) events.
 * Multiple callers (e.g. AppBootstrap + InstallAffordance) share a single
 * window listener so early prompts captured at startup remain available.
 * Returns cleanup function.
 */
export function listenForInstallPrompt(
  onPromptAvailable: () => void,
): () => void {
  if (typeof window === 'undefined') return () => {}
  promptSubscribers.add(onPromptAvailable)
  attachWindowInstallListeners()
  return () => {
    promptSubscribers.delete(onPromptAvailable)
    detachWindowInstallListenersIfIdle()
  }
}

/**
 * Listen for the browser `appinstalled` event.
 * Returns cleanup function.
 */
export function listenForAppInstalled(
  onInstalled: () => void,
): () => void {
  if (typeof window === 'undefined') return () => {}
  installedSubscribers.add(onInstalled)
  attachWindowInstallListeners()
  return () => {
    installedSubscribers.delete(onInstalled)
    detachWindowInstallListenersIfIdle()
  }
}

/**
 * Show the browser install prompt and resolve whether the user accepted.
 */
export async function showInstallPrompt(): Promise<boolean> {
  if (!deferredPrompt) return false
  const promptEvent = deferredPrompt
  deferredPrompt = null
  try {
    await promptEvent.prompt()
    const { outcome } = await promptEvent.userChoice
    if (outcome === 'accepted') {
      appInstalled = true
      for (const cb of promptSubscribers) cb()
      return true
    }
    for (const cb of promptSubscribers) cb()
    return false
  } catch {
    for (const cb of promptSubscribers) cb()
    return false
  }
}

/**
 * Detect current install state.
 */
export function getInstallState(): InstallPromptState {
  const native = isNative()
  const isInstalled =
    native ||
    appInstalled ||
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true

  const nativeName = native ? getPlatformName() : null
  const ua = navigator.userAgent.toLowerCase()
  const isIpadOs =
    /macintosh/.test(ua) &&
    typeof navigator.maxTouchPoints === 'number' &&
    navigator.maxTouchPoints > 1

  let platform: InstallPromptState['platform'] = 'unknown'
  if (nativeName === 'ios' || /iphone|ipad|ipod/.test(ua) || isIpadOs) platform = 'ios'
  else if (nativeName === 'android' || /android/.test(ua)) platform = 'android'
  else if (/win|mac|linux/.test(ua)) platform = 'desktop'

  return {
    canInstall: !native && !isInstalled && !!deferredPrompt,
    isInstalled,
    platform,
  }
}

/**
 * Request push notification permission and return the subscription.
 */
export async function requestPushPermission(): Promise<PushSubscription | null> {
  if (!('Notification' in window)) return null

  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return null

  if (!import.meta.env.VITE_VAPID_PUBLIC_KEY) return null
  if (!('serviceWorker' in navigator)) return null

  const registration = await navigator.serviceWorker.ready
  try {
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(
        import.meta.env.VITE_VAPID_PUBLIC_KEY || '',
      ) as BufferSource,
    })
    return subscription
  } catch {
    return null
  }
}

/**
 * Check current push notification state.
 */
export function getPushPermissionState(): 'prompt' | 'granted' | 'denied' | 'unsupported' {
  if (!('Notification' in window)) return 'unsupported'
  return Notification.permission as 'prompt' | 'granted' | 'denied'
}

/**
 * Send a local notification (for testing/offline use).
 */
export async function sendLocalNotification(
  title: string,
  options?: NotificationOptions
): Promise<void> {
  if (Notification.permission !== 'granted') return
  const reg = await navigator.serviceWorker?.ready
  if (reg) {
    reg.showNotification(title, {
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-72.png',
      // @ts-expect-error vibrate is supported in most browsers
      vibrate: [200, 100, 200],
      ...options,
    })
  }
}

/**
 * Open camera for photo capture.
 * Returns a File or null if cancelled.
 */
export function openCamera(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.capture = 'environment'
    input.onchange = () => {
      resolve(input.files?.[0] ?? null)
    }
    // Handle cancel
    const onFocus = () => {
      setTimeout(() => {
        if (!input.files?.length) resolve(null)
        window.removeEventListener('focus', onFocus)
      }, 300)
    }
    window.addEventListener('focus', onFocus)
    input.click()
  })
}

/**
 * Open media picker for photo/video selection.
 * Returns selected files.
 */
export function openMediaPicker(options?: {
  accept?: string
  multiple?: boolean
}): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = options?.accept ?? 'image/*,video/*'
    input.multiple = options?.multiple ?? true
    input.onchange = () => {
      resolve(Array.from(input.files ?? []))
    }
    const onFocus = () => {
      setTimeout(() => {
        if (!input.files?.length) resolve([])
        window.removeEventListener('focus', onFocus)
      }, 300)
    }
    window.addEventListener('focus', onFocus)
    input.click()
  })
}

/**
 * Convert a base64 VAPID key to Uint8Array for push subscription.
 */
function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i)
  }
  return outputArray
}

/**
 * Check if app update is available.
 */
export async function checkForUpdate(): Promise<boolean> {
  if (!('serviceWorker' in navigator)) return false
  const reg = await navigator.serviceWorker.ready
  await reg.update()
  return !!reg.waiting
}

/**
 * Apply pending service worker update.
 */
export function applyUpdate(): void {
  navigator.serviceWorker?.ready.then(reg => {
    reg.waiting?.postMessage({ type: 'SKIP_WAITING' })
    window.location.reload()
  })
}
