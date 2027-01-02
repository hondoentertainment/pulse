# GitHub Workflows

CI/CD pipelines in `.github/workflows/`. All workflows use Node.js 20 unless noted.

---

## Overview

| Workflow          | File              | Trigger                 | Purpose                              |
| ----------------- | ----------------- | ----------------------- | ------------------------------------ |
| **CI**            | `ci.yml`          | Push/PR to `main`       | Lint, test, build, smoke, audit      |
| **Deploy**        | `deploy.yml`      | Manual dispatch         | Vercel preview + optional production |
| **Lighthouse CI** | `lighthouse.yml`  | PR to `main`            | Performance, a11y, bundle budget     |
| **Native Sync**   | `native-sync.yml` | Tag `native-*` / manual | Capacitor sync artifact              |

---

## CI (`ci.yml`)

Runs on every push and pull request to `main`/`master`.

### Jobs

| Job                   | Timeout | Steps                               | Notes                                                                                                               |
| --------------------- | ------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `lint`                | 10 min  | `npm ci` → `npm run lint`           | ESLint, max warnings equals the current count                                                                       |
| `db-migrations`       | 20 min  | local Postgres → `scripts/ci-db.sh` | Applies migrations and `supabase/verify/security_indexes_and_write_rate_limit.sql`. Does not touch hosted Supabase. |
| `test`                | 10 min  | `npm ci` → `npm run test`           | Vitest unit suite                                                                                                   |
| `build`               | 15 min  | `npm ci` → `npm run build`          | TypeScript + Vite production build                                                                                  |
| `typecheck-strict`    | 15 min  | `npx tsc -b`                        | Strict TS (continue-on-error)                                                                                       |
| `smoke-preview-venue` | 20 min  | Playwright venue smoke              | Required shipping check                                                                                             |
| `smoke-preview`       | 5 min   | Alias — needs `smoke-preview-venue` | Satisfies stale branch protection                                                                                   |
| `dependency-audit`    | 10 min  | `npm audit --audit-level=high`      | Uploads JSON report artifact                                                                                        |

### Concurrency

```yaml
group: ci-${{ github.workflow }}-${{ github.ref }}
cancel-in-progress: true
```

In-flight CI on the same branch is cancelled when a new push arrives.

### Artifacts

| Name                | Contents                   |
| ------------------- | -------------------------- |
| `playwright-report` | HTML report + test-results |
| `npm-audit-report`  | `audit-report.json`        |

Details: [CI Gates](ci-gates.md).

---

## Deploy (`deploy.yml`)

Manual workflow — GitHub Actions → Deploy → Run workflow.

### Inputs

| Input    | Options                 | Default   |
| -------- | ----------------------- | --------- |
| `target` | `preview`, `production` | `preview` |

### Jobs

```
quality_gate
    ├── npm run build
    └── npm run test:smoke
        │
        ▼
deploy_preview (always)
    ├── vercel pull --environment=preview
    ├── vercel build
    └── vercel deploy --prebuilt
        │
        ▼
deploy_production (if target=production)
    ├── vercel pull --environment=production
    ├── vercel build --prod
    └── vercel deploy --prebuilt --prod
```

### Required secrets

| Secret              | Purpose            |
| ------------------- | ------------------ |
| `VERCEL_TOKEN`      | Vercel API token   |
| `VERCEL_ORG_ID`     | Vercel team/org ID |
| `VERCEL_PROJECT_ID` | Linked project ID  |

### Concurrency

```yaml
group: deploy-${{ github.ref }}
cancel-in-progress: false
```

Deploys are never cancelled mid-flight.

Full deploy guide: [Deployment Guide](deployment.md).

---

## Lighthouse CI (`lighthouse.yml`)

Runs on pull requests to `main`/`master`.

### Steps

1. `npm ci` + `npm run build`
2. Install `serve` globally
3. Run `treosh/lighthouse-ci-action@v12` with `lighthouserc.json`
4. Check total JS bundle ≤ 1500 KB
5. Report per-chunk breakdown in GitHub step summary

### Config

`lighthouserc.json` defines URL targets and assertion thresholds for performance, accessibility, best practices, and SEO. Those assertions are errors. A score under the threshold fails the workflow.

---

## Native Sync (`native-sync.yml`)

Runs on tags matching `native-*` or manual dispatch.

### Purpose

Verifies `cap sync` succeeds after a web build. Does **not** compile native apps (requires macOS/Xcode for iOS).

### Steps

1. Bun 1.4.4 (`oven-sh/setup-bun`), then `bun install --frozen-lockfile`
2. `bun run build`
3. `bunx cap sync` (continue-on-error if native projects not committed)

Bun 1.1 cannot parse text `bun.lock` (`lockfileVersion` 1). The workflow pins Bun 1.4.4, which is the Bun that writes this lockfile. After any `package.json` change, regenerate with Bun 1.4.4 (`bun install --lockfile-only`). CI runs `node scripts/check-bun-lock.mjs` on `typecheck-strict` and fails when the ranges or overrides in `bun.lock` differ from `package.json`. Dependabot's npm updates do not refresh `bun.lock`. 4. Upload artifact: `dist/`, `ios/`, `android/`, `capacitor.config.ts`

Retention: 14 days.

---

## Required GitHub branch protection

Recommended for `main`:

| Required check | Source job         |
| -------------- | ------------------ |
| Lint           | `ci.yml` → `lint`  |
| Test           | `ci.yml` → `test`  |
| Build          | `ci.yml` → `build` |

Optional but recommended:

- `smoke-preview`
- Lighthouse CI on PRs

See [RELEASE_CHECKS.md](../RELEASE_CHECKS.md).

---

## Local CI simulation

```bash
npm run release-check          # lint + test + build + audit
npm run test:smoke             # E2E against preview
node scripts/check-bundle-size.mjs   # bundle budget
```

---

## Adding a new workflow

1. Create `.github/workflows/my-workflow.yml`
2. Use `actions/checkout@v4` + `actions/setup-node@v4` with `node-version: 20`
3. Run `npm ci` (not `npm install`) for reproducible builds
4. Document the workflow in this file
5. Add required checks to branch protection if blocking

---

## Related docs

- [CI Gates](ci-gates.md)
- [Deployment Guide](deployment.md)
- [Testing Guide](testing.md)
- [Bundle Budget](bundle-budget.md)
