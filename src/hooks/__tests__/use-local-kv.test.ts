// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_KV_PREFIX, useLocalKV } from '@/hooks/use-local-kv'

describe('useLocalKV', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    window.localStorage.clear()
  })

  it('returns default value on initial read when key is absent', () => {
    const { result } = renderHook(() => useLocalKV('unitSystem', 'imperial'))
    expect(result.current[0]).toBe('imperial')
  })

  it('reads existing persisted value from namespaced localStorage key on initial mount', () => {
    window.localStorage.setItem(`${LOCAL_KV_PREFIX}unitSystem`, JSON.stringify('metric'))

    const { result } = renderHook(() => useLocalKV('unitSystem', 'imperial'))
    expect(result.current[0]).toBe('metric')
  })

  it('persists direct updates to localStorage and updates state', () => {
    const { result } = renderHook(() => useLocalKV('unitSystem', 'imperial'))

    act(() => {
      result.current[1]('metric')
    })

    expect(result.current[0]).toBe('metric')
    expect(window.localStorage.getItem(`${LOCAL_KV_PREFIX}unitSystem`)).toBe(
      JSON.stringify('metric'),
    )
  })

  it('supports functional updater callbacks including consecutive updates', () => {
    const { result } = renderHook(() => useLocalKV<string[]>('items', []))

    act(() => {
      result.current[1]((current) => [...current, 'first'])
      result.current[1]((current) => [...current, 'second'])
    })

    expect(result.current[0]).toEqual(['first', 'second'])
    expect(JSON.parse(window.localStorage.getItem(`${LOCAL_KV_PREFIX}items`) ?? '[]')).toEqual([
      'first',
      'second',
    ])
  })

  it('recovers safely from malformed JSON in localStorage', () => {
    window.localStorage.setItem(`${LOCAL_KV_PREFIX}notification-settings`, '{not valid json')

    const defaults = { friendPulses: true, weeklyDigest: false }
    const { result } = renderHook(() => useLocalKV('notification-settings', defaults))

    expect(result.current[0]).toEqual(defaults)
  })

  it('falls back to in-memory state when localStorage.getItem and setItem throw', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Access denied', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })

    const { result } = renderHook(() => useLocalKV('restricted-key', 'default'))
    expect(result.current[0]).toBe('default')

    act(() => {
      result.current[1]('in-memory-value')
    })

    expect(result.current[0]).toBe('in-memory-value')
  })

  it('synchronizes updates across multiple hook instances in the same tab', () => {
    const first = renderHook(() => useLocalKV('shared-pref', 'imperial'))
    const second = renderHook(() => useLocalKV('shared-pref', 'imperial'))

    expect(first.result.current[0]).toBe('imperial')
    expect(second.result.current[0]).toBe('imperial')

    act(() => {
      first.result.current[1]('metric')
    })

    expect(first.result.current[0]).toBe('metric')
    expect(second.result.current[0]).toBe('metric')
  })

  it('synchronizes updates from cross-tab storage events and resets on removal', () => {
    const { result } = renderHook(() => useLocalKV('unitSystem', 'imperial'))

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: `${LOCAL_KV_PREFIX}unitSystem`,
          newValue: JSON.stringify('metric'),
        }),
      )
    })
    expect(result.current[0]).toBe('metric')

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: `${LOCAL_KV_PREFIX}unitSystem`,
          newValue: null,
        }),
      )
    })
    expect(result.current[0]).toBe('imperial')
  })
})
