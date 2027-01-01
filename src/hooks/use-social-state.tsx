import { createContext, useContext } from 'react'
import type { User } from '@/lib/types'

export interface SocialState {
  // User (shared — needed for social features)
  currentUser: User | undefined
  setCurrentUser: (fn: ((u: User | undefined) => User) | User) => void
}

export const SocialContext = createContext<SocialState | null>(null)

export function useSocialState(): SocialState {
  const ctx = useContext(SocialContext)
  if (!ctx) throw new Error('useSocialState must be used within SocialProvider')
  return ctx
}
