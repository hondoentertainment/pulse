import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { scanApiDirectory } from '../../scripts/check-no-in-memory-api-stores.mjs'

describe('check-no-in-memory-api-stores CI guard', () => {
  it('passes on the repository api/ directory', () => {
    const result = scanApiDirectory(join(process.cwd(), 'api'))
    expect(result.scannedCount).toBeGreaterThan(0)
    expect(result.violations).toEqual([])
  })

  it('flags globalThis.__*Store and placeholder.supabase.co in non-test files while ignoring tests', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pulse-store-guard-'))
    try {
      writeFileSync(
        join(dir, 'bad-store.ts'),
        'const s = globalThis.__myFakeStore ?? []\nexport default s\n',
      )
      writeFileSync(
        join(dir, 'bad-url.ts'),
        'export const url = "https://placeholder.supabase.co/storage/v1/object/public/x"\n',
      )
      mkdirSync(join(dir, '__tests__'))
      writeFileSync(
        join(dir, '__tests__', 'allowed.test.ts'),
        'globalThis.__testOnlyStore = []\nconst u = "https://placeholder.supabase.co/x"\n',
      )

      const result = scanApiDirectory(dir)
      expect(result.violations).toHaveLength(2)
      expect(result.violations.map((v: { file: string }) => v.file).sort()).toEqual([
        'bad-store.ts',
        'bad-url.ts',
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
