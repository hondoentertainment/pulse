# AGENTS.md

Repository guidance for coding agents and contributors working in `pulse`.

## Local and CI Check Parity

Local scripts in `package.json` are kept in parity with `.github/workflows/ci.yml`. Run the matching local commands before pushing changes:

| Local Command | CI Job (`.github/workflows/ci.yml`) | What It Checks |
| --- | --- | --- |
| `npm run typecheck` | `typecheck-strict` | Strict TypeScript project build (`tsc -b`), 0 errors allowed. |
| `npm run lint` | `lint` | ESLint across all `.ts`/`.tsx` files with strict unused-vars and `jsx-a11y` rules enforced as errors, and a ratcheted `--max-warnings` ceiling. |
| `npm run test` | `test` (`npm run test:coverage`) | Vitest unit and component test suite (Node 22+ required by `jsdom` 30). |
| `npm run build` | `build` | Strict `tsc -b` followed by Vite production bundle (`vite build`). |
| `npm run check:bun-lock` | `typecheck-strict` | Verifies `bun.lock` stays in sync with `package.json`. |
| `npm run check:api-node-esm` | `api-node-esm` | Verifies every `api/**` entrypoint loads cleanly under Node ESM (relative imports require `.js` extensions). |
| `npm run bundle-size` | `bundle-size` | Checks built production assets against bundle-size budgets (run after `npm run build`). |
| `npm run release-check` | Combined local gate | Runs `check:bun-lock`, `lint`, `test`, `build`, and `audit` (`npm audit --audit-level=high`) in sequence. |

## Quick Verification Flow

```bash
npm run check:bun-lock
npm run typecheck
npm run check:api-node-esm
npm run lint
npm run test
npm run build
npm run bundle-size
```

Or run the combined pre-push gate:

```bash
npm run release-check
```

## Notes

- **Active development**: Use `npm run dev` while iterating; `npm run build` runs full strict `tsc -b` before `vite build`.
- **Map tiles during local builds**: If `VITE_STREET_TILES` is unset in a local or sandbox environment, pass `VITE_ALLOW_DEV_TILE_FALLBACK=true` when running `npm run build` or `npm run release-check`.
- **ESLint rules**: High-signal `@typescript-eslint/no-unused-vars` and `jsx-a11y/*` rules are enforced as errors. Do not weaken `--max-warnings` or re-enable `--noCheck` in `package.json`. The four gesture-related `jsx-a11y` rules documented in `eslint.config.js` remain intentionally disabled because the app uses `motion.button` and custom gestures.
- **API ESM imports**: Vercel executes `api/**` as native Node ESM. Always use explicit `.js` extensions on relative imports inside `api/**` and any shared modules imported by `api/**`.
