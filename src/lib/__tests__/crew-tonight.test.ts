import { describe, expect, it } from 'vitest'
import {
  canSaveCrewTonight,
  crewTonightAuthPath,
  crewTonightInviteUrl,
  getCurrentNightDate,
  sanitizeCrewMemberIds,
  toggleCrewMember,
} from '../crew-tonight'

describe('crew tonight', () => {
  it('picks 2–4 followed people and reuses the invite link', () => {
    expect(sanitizeCrewMemberIds(['a', 'b', 'c', 'd', 'e'], ['a', 'b', 'c', 'd', 'e', 'a'])).toEqual([
      'a', 'b', 'c', 'd',
    ])
    expect(canSaveCrewTonight(['a'])).toBe(false)
    expect(canSaveCrewTonight(['a', 'b'])).toBe(true)
    expect(toggleCrewMember(['a', 'b'], 'c', ['a', 'b', 'c'])).toEqual(['a', 'b', 'c'])
    expect(crewTonightInviteUrl('neumos', 'https://pulse-chi-nine.vercel.app')).toContain('from=invite')
    expect(crewTonightAuthPath('neumos')).toContain('/auth?next=')
  })

  it('aligns night_date with America/Los_Angeles timezone', () => {
    // 03:30 UTC on Oct 2 is still 20:30 PDT on Oct 1 in America/Los_Angeles
    expect(getCurrentNightDate(new Date('2026-10-02T03:30:00.000Z'))).toBe('2026-10-01')
    // 07:30 UTC on Oct 2 is 00:30 PDT on Oct 2 in America/Los_Angeles
    expect(getCurrentNightDate(new Date('2026-10-02T07:30:00.000Z'))).toBe('2026-10-02')
  })
})
