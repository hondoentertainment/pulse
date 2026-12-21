# National discovery rollout

## Coverage

The [catalog sources](data/national-directory.md) document the July 2025 Census ranking by incorporated place, venue data and licensing. Seattle keeps its launch rooms and adds the existing 500-room OSM catalog. Portland and San Francisco keep their curated launch rooms and add OpenStreetMap extras. The other cities use a directory of named OpenStreetMap nightlife POIs on top of the original stable IDs. Hours appear only when OSM `opening_hours` parses cleanly. Tonight hides dance schools, fitness studios, museums, and chain restaurants without deleting venue IDs. Sparse markets such as Bakersfield stay thinner because OpenStreetMap has fewer tagged nightlife rooms there. Confirm addresses, operating status, hours and categories with local operators before promoting individual markets.

The listing directory supplies names and locations only. Scheduled results need published or sold-out events in the selected city. Forecasts use local time, day of week, venue category and scheduled shows. They are estimates. The live view uses recent reports and excludes expired, hidden and pending posts. Only the latest rating per reporter contributes to energy. A rating expires after at most 90 minutes. Door data expires after 30 minutes.

## Deploy

1. Test against a staging copy of the existing Pulse Supabase database with earlier migrations applied. Apply `20261215010000_national_directory.sql`, `20261215020000_night_polls.sql`, `20261219180000_national_directory_expand.sql`, then `20261220160000_national_directory_enrich.sql`. The seed preserves existing IDs and skips conflicts. Enrichment writes street addresses and parseable OSM hours only. Check for duplicate businesses and unexpected conflicts before production.
2. Configure `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` at build time. Set server-side `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `ANTHROPIC_API_KEY` for authenticated concierge requests. Keep private keys out of client variables. Leave the end-to-end authentication bypass and visual preview disabled.
3. Clear `VITE_LAUNCHED_CITIES` and rebuild for all 50 cities. For a limited rollout, set it to a list such as `Seattle,WA;Portland,OR;San Francisco,CA`. Seattle is the default when available.
4. The street map defaults to OpenStreetMap standard tiles. For national traffic, configure a suitable tile service with `VITE_STREET_TILES` using a URL containing `{z}/{x}/{y}`, and confirm provider attribution and deployment policies.
5. Build with `npm ci && npm run build` and run `npm run bundle-size`. Run unit tests and the Playwright suite in a separate test environment.

## Release checks

- Browse as a guest in Seattle, New York and Aurora. Verify map labels, search, saved places and shared plans after reload. Denying location must leave the directory usable.
- Confirm a fresh rating appears and expires. Confirm that a city with no ratings shows Unknown, with any forecast labeled separately.
- With two signed-in accounts, create a two-to-four-stop poll, open its shared link, vote and change a vote. Links reveal aggregate counts only. Guests can view results. Polls close after 12 hours.
- Confirm an authenticated concierge request stays in the selected city. Check the venue dashboard with a verified operator and an account without a claim.
- To narrow availability again, restore the city allowlist and rebuild. Retain the additive database changes to preserve reports and votes.
