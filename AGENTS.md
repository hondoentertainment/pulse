# AGENTS.md

Guidelines and local verification commands for contributors and coding agents working in `pulse`.

## Package Manager & Runtime

- Node.js: `20` for lint/typecheck/build/audit jobs and `22` for unit tests (`jsdom` 30), matching `.github/workflows/ci.yml`
- Package manager: `npm` (`npm ci` installs dependencies and activates Husky git hooks via `prepare`)
- Lockfile parity: Keep both `package-lock.json` and `bun.lock` in sync whenever dependencies change (`npm run check:bun-lock` enforces parity in CI)

## Local Verification Commands (CI Parity)

Run these commands locally before pushing to match `.github/workflows/ci.yml`:

| Check              | Command                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------- |
| Bun lockfile check | `npm run check:bun-lock`                                                                          |
| Format check       | `npm run format:check`                                                                            |
| Auto-format        | `npm run format`                                                                                  |
| Strict typecheck   | `npx tsc -b`                                                                                      |
| Lint               | `npm run lint` (`eslint . --max-warnings=185`)                                                    |
| Unit tests         | `npm run test:coverage` (or `npm test` without coverage)                                          |
| API Node ESM check | `npm run check:api-node-esm`                                                                      |
| Build              | `npm run build` (locally set `VITE_ALLOW_DEV_TILE_FALLBACK=true` if `VITE_STREET_TILES` is unset) |
| Bundle size        | `npm run bundle-size`                                                                             |
| Dependency audit   | `npm run audit` (`npm audit --audit-level=high`)                                                  |
| Venue smoke E2E    | `npm run test:smoke:venue`                                                                        |
| DB migrations      | `bash scripts/ci-db.sh` (requires PostgreSQL 16 + PostGIS)                                        |

## Pre-commit Hooks

- Husky runs `.husky/pre-commit`, which executes `npx lint-staged`.
- Staged TypeScript files (`*.ts`, `*.tsx`) are formatted with Prettier and checked with ESLint.
- Other staged files supported by Prettier are formatted automatically.
- Do not bypass hooks with `--no-verify` unless explicitly requested.
