import { useEffect, useState } from 'react'
import { useSupabaseAuth } from '@/hooks/use-supabase-auth'
import { isAdminSession } from '@/lib/ops-client'
import { listMyVenueClaims } from '@/lib/data/venue-claims'
import { hasSupabaseConfig } from '@/lib/supabase'
import { readE2eVerifiedClaimVenueId } from '@/lib/e2e-claim-seed'

type SessionLike = {
  user?: {
    id?: string
    app_metadata?: Record<string, unknown>
    role?: string
  }
} | null | undefined

/**
 * True only for sessions carrying a server-controlled moderator or admin role
 * in `app_metadata.role`. Regular consumers, guests, and default preview users
 * return false.
 */
export function isModeratorSession(session: SessionLike): boolean {
  if (isAdminSession(session)) return true
  const appRole = session?.user?.app_metadata?.role
  return typeof appRole === 'string' && appRole === 'moderator'
}

export interface OperatorAccess {
  canModerate: boolean
  hasVerifiedVenueClaim: boolean
  isLoading: boolean
}

export function useOperatorAccess(options?: { checkClaims?: boolean }): OperatorAccess {
  const checkClaims = options?.checkClaims ?? true
  const { session, isLoading, isPlaceholder } = useSupabaseAuth()
  const userId = session?.user?.id ?? null
  const canModerate = isModeratorSession(session)
  const [hasServerVerifiedClaim, setHasServerVerifiedClaim] = useState(false)

  useEffect(() => {
    if (!checkClaims || !userId || !hasSupabaseConfig || isPlaceholder) {
      setHasServerVerifiedClaim(false)
      return
    }
    let cancelled = false
    void listMyVenueClaims(userId)
      .then((claims) => {
        if (!cancelled) {
          setHasServerVerifiedClaim(claims.some((claim) => claim.status === 'verified'))
        }
      })
      .catch(() => {
        if (!cancelled) setHasServerVerifiedClaim(false)
      })
    return () => {
      cancelled = true
    }
  }, [checkClaims, isPlaceholder, userId])

  const hasSeededVerifiedClaim = Boolean(userId && !hasSupabaseConfig && readE2eVerifiedClaimVenueId())
  const hasVerifiedVenueClaim = Boolean(userId && (hasServerVerifiedClaim || hasSeededVerifiedClaim))

  return {
    canModerate,
    hasVerifiedVenueClaim,
    isLoading,
  }
}
