import { useCallback, useEffect, useRef, useState } from 'react'

export const LOCAL_KV_PREFIX = 'pulse:kv:'
const LOCAL_KV_EVENT = 'pulse:local-kv-change'

interface LocalKvChangeDetail {
  storageKey: string
  value: unknown
}

function getStorageKey(key: string): string {
  return `${LOCAL_KV_PREFIX}${key}`
}

function parseStoredValue<T>(raw: string, fallback: T): T {
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed === undefined ? fallback : (parsed as T)
  } catch {
    return fallback
  }
}

function readStoredValue<T>(storageKey: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (raw === null) return fallback
    return parseStoredValue(raw, fallback)
  } catch {
    return fallback
  }
}

function writeStoredValue<T>(storageKey: string, value: T): void {
  if (typeof window === 'undefined') return
  try {
    if (value === undefined) {
      window.localStorage.removeItem(storageKey)
      return
    }
    window.localStorage.setItem(storageKey, JSON.stringify(value))
  } catch {
    // Storage can be unavailable or full in private or restricted browser contexts.
  }
}

function dispatchLocalKvChange(storageKey: string, value: unknown): void {
  if (typeof window === 'undefined') return
  try {
    window.dispatchEvent(
      new CustomEvent<LocalKvChangeDetail>(LOCAL_KV_EVENT, {
        detail: { storageKey, value },
      }),
    )
  } catch {
    // Ignore event dispatch errors in restricted environments.
  }
}

export type LocalKvSetter<T> = (value: T | ((current: T) => T)) => void

/**
 * Browser localStorage-backed key-value hook with [value, setValue] tuple
 * semantics, safe error fallbacks, and same-tab / cross-tab synchronization.
 */
export function useLocalKV<T>(
  key: string,
  defaultValue: T,
): readonly [T, LocalKvSetter<T>] {
  const storageKey = getStorageKey(key)
  const defaultValueRef = useRef<T>(defaultValue)
  defaultValueRef.current = defaultValue

  const [value, setStateValue] = useState<T>(() =>
    readStoredValue(storageKey, defaultValueRef.current),
  )

  const valueRef = useRef<T>(value)
  valueRef.current = value

  const prevStorageKeyRef = useRef<string>(storageKey)
  useEffect(() => {
    if (prevStorageKeyRef.current === storageKey) return
    prevStorageKeyRef.current = storageKey
    const next = readStoredValue(storageKey, defaultValueRef.current)
    valueRef.current = next
    setStateValue(next)
  }, [storageKey])

  useEffect(() => {
    if (typeof window === 'undefined') return

    const handleLocalChange = (event: Event) => {
      const detail = (event as CustomEvent<LocalKvChangeDetail>).detail
      if (!detail || detail.storageKey !== storageKey) return
      const next = detail.value as T
      if (Object.is(valueRef.current, next)) return
      valueRef.current = next
      setStateValue(next)
    }

    const handleStorage = (event: StorageEvent) => {
      if (event.key === null) {
        const fallback = defaultValueRef.current
        valueRef.current = fallback
        setStateValue(fallback)
        return
      }
      if (event.key !== storageKey) return
      if (event.newValue === null) {
        const fallback = defaultValueRef.current
        valueRef.current = fallback
        setStateValue(fallback)
        return
      }
      const next = parseStoredValue(event.newValue, defaultValueRef.current)
      valueRef.current = next
      setStateValue(next)
    }

    window.addEventListener(LOCAL_KV_EVENT, handleLocalChange)
    window.addEventListener('storage', handleStorage)
    return () => {
      window.removeEventListener(LOCAL_KV_EVENT, handleLocalChange)
      window.removeEventListener('storage', handleStorage)
    }
  }, [storageKey])

  const setValue = useCallback<LocalKvSetter<T>>(
    (updater) => {
      const current = valueRef.current
      const nextValue =
        typeof updater === 'function'
          ? (updater as (current: T) => T)(current)
          : updater

      valueRef.current = nextValue
      setStateValue(nextValue)
      writeStoredValue(storageKey, nextValue)
      dispatchLocalKvChange(storageKey, nextValue)
    },
    [storageKey],
  )

  return [value, setValue] as const
}
