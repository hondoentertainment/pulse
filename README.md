# Pulse

Pulse helps people pick a place to go tonight, see recent crowd reports and share a plan with friends.

Production: https://pulse-chi-nine.vercel.app/

## Product

Browse the 50 largest U.S. cities by population, one city at a time. Seattle remains the default. See the [national rollout guide](docs/national-discovery.md) for catalog sources, deployment settings and checks.

## How it works

1. **Tonight** ranks listings by preferences, nearby events, saved places and current reports. Guests can browse, save places locally and compare up to four stops.
2. **Map** plots venues on streets. Tap a group to zoom in, or choose an individual venue from the list.
3. **Pulse** accepts a rating, optional photo or video, and caption. Quiet, Chill, Buzzing and Electric require a recent report. Unknown means there is no fresh rating.
4. **Friends and Profile** provide social activity, account settings and access to the venue dashboard for verified operators.

## Still operations work (not product invention)

- Apply the required Supabase migrations in order, including the national directory, night polls, and the OSM directory expansion
- Set `VITE_SUPABASE_*` (and rebuild) so production is not fixture-only
- Leftover Signal SQL tables (`signal_entries`, `signal_profiles`, `signal_pilot_signups`, `signal_push_subscriptions`) may still exist in shared databases — they are unused by the app and were not dropped in this cut

## Tech stack

| Layer         | Technologies                                                  |
| ------------- | ------------------------------------------------------------- |
| **Framework** | React 19, TypeScript, Vite 7                                  |
| **Styling**   | Tailwind CSS 4, CSS variables, dark nightlife theme           |
| **UI**        | Shadcn/Radix, Lucide, Phosphor                                |
| **State**     | TanStack Query, app state hooks                               |
| **Backend**   | Supabase (PostgreSQL, Auth, RLS) + Vercel serverless `/api/*` |
| **Testing**   | Vitest, Playwright (venue smoke)                              |
| **PWA**       | Vite PWA / `public/sw.js`                                     |

## Local development

**Prerequisites:** Node.js 20+, npm

```bash
npm install
npm run dev
```

```bash
npm run test
npm run test:smoke:venue
npm run lint
npm run build
```

Copy `.env.example` to `.env`. No vars are required for a local venue loop (seeded fixtures). Persistence needs Supabase — [docs/environment-variables.md](docs/environment-variables.md).

## Project structure

```
src/
├── App.tsx                 # Always mounts the venue shell
├── VenueApp.tsx            # AppProviders + AppRoutes
├── components/             # Map, trending, venue, create pulse
api/                        # Serverless handlers
supabase/migrations/        # Venue (+ leftover unused Signal) SQL
e2e/                        # Playwright venue smokes
docs/runbooks/              # Venue staging and ops
```

## Documentation

| Document                                                         | Description                       |
| ---------------------------------------------------------------- | --------------------------------- |
| [PRD.md](PRD.md)                                                 | Venue + map product requirements  |
| [RECOMMENDED_NEXT_STEPS.md](RECOMMENDED_NEXT_STEPS.md)           | Current ops queue                 |
| [docs/getting-started.md](docs/getting-started.md)               | Install and env                   |
| [docs/runbooks/venue-staging.md](docs/runbooks/venue-staging.md) | Venue preview / production checks |
| [docs/environment-variables.md](docs/environment-variables.md)   | Env reference                     |
| [docs/README.md](docs/README.md)                                 | Full docs index                   |

## License

Private repository. All rights reserved.
