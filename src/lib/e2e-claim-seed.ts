import { isE2EAuthBypassEnabled } from '@/lib/supabase';
import { USE_SUPABASE_BACKEND } from '@/lib/data/config';

/** Playwright-only: sessionStorage key to seed a verified mock claim (no admin invent). */
export const E2E_VERIFIED_CLAIM_KEY = 'pulse:e2e:verified-claim';

export function readE2eVerifiedClaimVenueId(): string | null {
  if (!isE2EAuthBypassEnabled || USE_SUPABASE_BACKEND) return null;
  try {
    return sessionStorage.getItem(E2E_VERIFIED_CLAIM_KEY);
  } catch {
    return null;
  }
}
