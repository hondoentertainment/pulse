# Database Schema

Reference for the Supabase PostgreSQL schema defined in `supabase/migrations/`. Apply migrations with [Backend Migration](backend-migration.md).

**Extensions:** PostGIS 3.3.7 in schema `extensions` (`venues.geom`). `20261015140000_move_postgis_to_extensions.sql` moves it out of `public` so `spatial_ref_sys` is not exposed. Verify with `supabase/verify/postgis_extensions_schema.sql`.

**Auth:** `profiles` extends `auth.users`. Most tables FK to `profiles(id)` or `auth.users(id)`.

---

## Migration inventory

| File                                                       | Domain                                                                                                                                                                                                   |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20260322000000_initial_schema.sql`                        | profiles, venues, pulses, notifications                                                                                                                                                                  |
| `20260329000001_add_missing_tables_and_columns.sql`        | presence, events, extra columns                                                                                                                                                                          |
| `20260329000002_rls_policies.sql`                          | Initial RLS                                                                                                                                                                                              |
| `20260329000003_realtime.sql`                              | Realtime publication                                                                                                                                                                                     |
| `20260417000001_core_tables_and_soft_delete.sql`           | reactions, check_ins, follows, soft-delete                                                                                                                                                               |
| `20260417000002_rls_policies_enforcement.sql`              | Full RLS policy set                                                                                                                                                                                      |
| `20260417000003_ticketing_and_reservations.sql`            | events, tickets, reservations, venue_staff                                                                                                                                                               |
| `20260417000004_safety_kit.sql`                            | emergency contacts, safety sessions                                                                                                                                                                      |
| `20260417000005_ai_concierge.sql`                          | concierge sessions, messages, plans                                                                                                                                                                      |
| `20260417000006_venue_structured_metadata.sql`             | dress code, cover charge, accessibility                                                                                                                                                                  |
| `20260417000007_ticket_scans.sql`                          | door scan fields, venue_staff roles                                                                                                                                                                      |
| `20260417000008_push_tokens.sql`                           | device push tokens                                                                                                                                                                                       |
| `20260417000009_creator_economy.sql`                       | creators, referrals, payouts                                                                                                                                                                             |
| `20260417000010_video_pulses.sql`                          | video metadata, reports, storage bucket                                                                                                                                                                  |
| `20260428000000_venue_feedback_leadership.sql`             | live reports, aggregates, pulse_reactions                                                                                                                                                                |
| `20260429000000_realtime_venue_intelligence.sql`           | score functions, wait times, intelligence                                                                                                                                                                |
| `20260816000000_signal_core.sql`                           | Leftover unused Signal entries + profiles (not dropped)                                                                                                                                                  |
| `20260816000001_signal_pilot_signups.sql`                  | Leftover unused Pulse Pro waitlist emails (not dropped)                                                                                                                                                  |
| `20260816000002_signal_push_subscriptions.sql`             | Leftover unused Web Push endpoints (not dropped)                                                                                                                                                         |
| `20260825000000_venue_signal_seattle_launch.sql`           | Seattle neighborhoods, venue_signals, scouts, arrivals                                                                                                                                                   |
| `20260909000000_live_reviews.sql`                          | Live reviews + heatmap                                                                                                                                                                                   |
| `20260909120000_seattle_launch_venue_catalog.sql`          | Idempotent 33-venue Seattle catalog upsert                                                                                                                                                               |
| `20260909180000_seattle_osm_venue_catalog.sql`             | Idempotent 500-venue Seattle OSM nightlife catalog                                                                                                                                                       |
| `20260910140000_venue_claims_and_report_queue.sql`         | `venue_claims` + `pulse_reports.status`                                                                                                                                                                  |
| `20260911000000_owner_report_triage.sql`                   | Owner/staff RLS to read + dismiss venue reports                                                                                                                                                          |
| `20260912000000_venue_claim_verified_badge.sql`            | `venues.claim_verified` + public `venue_claim_badges`                                                                                                                                                    |
| `20261113170000_venue_claim_badges_security_invoker.sql`   | Recreate `venue_claim_badges` as `security_invoker` over `venues.claim_verified`                                                                                                                         |
| `20261113230427_security_advisor_function_grants.sql`      | Empty `search_path` on flagged functions; revoke client `EXECUTE` on security-definer functions the app does not call                                                                                    |
| `20261129120000_security_indexes_and_write_rate_limit.sql` | Events INSERT scoped to venue staff/verified claimants (no owner column). Owner report updates limited to status and resolution. FK covering indexes. Duplicate index drops. `assert_api_rate_limit`.    |
| `20260912120000_venue_follows_push_claim_rate.sql`         | Reuses `follows` + `push_tokens` + `notifications`; web-push columns on `push_tokens`; domain-match claim RPC; pulse rate-limit trigger. Does **not** create `venue_follows` / `web_push_subscriptions`. |

Verification queries: [supabase/verify/signal_launch.sql](../supabase/verify/signal_launch.sql) (leftover Signal tables), [supabase/verify/seattle_launch_venues.sql](../supabase/verify/seattle_launch_venues.sql) (533 Seattle venues), [supabase/verify/venue_claims.sql](../supabase/verify/venue_claims.sql), [supabase/verify/venue_claim_badges_security_invoker.sql](../supabase/verify/venue_claim_badges_security_invoker.sql) (`security_invoker` badge view), [supabase/verify/follows.sql](../supabase/verify/follows.sql), [supabase/verify/push_tokens.sql](../supabase/verify/push_tokens.sql), [supabase/verify/notifications.sql](../supabase/verify/notifications.sql), [supabase/verify/venue_claim_domain.sql](../supabase/verify/venue_claim_domain.sql), [supabase/verify/pulse_rate_limit.sql](../supabase/verify/pulse_rate_limit.sql), [supabase/verify/security_advisor_function_grants.sql](../supabase/verify/security_advisor_function_grants.sql) (empty `search_path`, security-definer `EXECUTE`, deny-all notice tables).

---

## Leftover Pulse Signal tables (unused)

The Signal product was removed. These tables may still exist in shared databases. They are **not** used by the venue app. No drop migration was added.

Owner-only RLS. `ON DELETE CASCADE` from `auth.users`.

### `signal_entries`

| Column                                      | Type   | Notes                         |
| ------------------------------------------- | ------ | ----------------------------- |
| `id`                                        | UUID   | PK                            |
| `user_id`                                   | UUID   | FK → `auth.users`             |
| `day_key`                                   | TEXT   | Local `YYYY-MM-DD`            |
| `check_in_window`                           | TEXT   | `morning` \| `evening`        |
| `score`                                     | INT    | 0–100                         |
| `energy`, `mood`, `stress`, `sleep_quality` | INT    | 1–10                          |
| `tags`                                      | TEXT[] | Up to 3 in the UI             |
| `focus`                                     | TEXT   | energy / mood / focus / sleep |

**Unique:** `(user_id, day_key, check_in_window)` — two check-ins per day max.

### `signal_profiles`

Reminder time/timezone/enabled plus tracking focus and goal. PK `user_id`.

### `signal_pilot_signups`

Idempotent Pulse Pro waitlist. Unique `(email, source)`.

### `signal_push_subscriptions`

Web Push endpoints (`endpoint`, `p256dh`, `auth`). Unique `endpoint`.

---

## Core

### `profiles`

User profile extending `auth.users`.

| Column                                          | Type          | Notes                 |
| ----------------------------------------------- | ------------- | --------------------- |
| `id`                                            | UUID          | PK, FK → `auth.users` |
| `username`                                      | TEXT          | UNIQUE, required      |
| `display_name`, `bio`                           | TEXT          |                       |
| `profile_photo_url`                             | TEXT          |                       |
| `friends`, `favorite_venues`, `followed_venues` | UUID[]/TEXT[] | Legacy arrays         |
| `credibility_score`                             | FLOAT         | Default 1.0           |
| `presence_settings`                             | JSONB         |                       |
| `venue_check_in_history`                        | JSONB         |                       |
| `post_streak`, `last_post_date`                 | INT/DATE      |                       |
| `created_at`, `updated_at`, `deleted_at`        | TIMESTAMPTZ   | Soft-delete           |

**RLS:** Public SELECT; owner INSERT/UPDATE.

### `venues`

Venue catalog with live intelligence fields.

| Column                                   | Type                               | Notes                                                                         |
| ---------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------- |
| `id`                                     | UUID                               | PK                                                                            |
| `name`                                   | TEXT                               |                                                                               |
| `location_lat`, `location_lng`           | FLOAT                              |                                                                               |
| `geom`                                   | `extensions.geometry(Point, 4326)` | Stored generated point from `location_lng` / `location_lat`                   |
| `city`, `state`, `category`              | TEXT                               |                                                                               |
| `pulse_score`, `score_velocity`          | FLOAT                              | Live energy (0–100)                                                           |
| `last_pulse_at`, `last_activity`         | TIMESTAMPTZ                        |                                                                               |
| `pre_trending`, `pre_trending_label`     | BOOL/TEXT                          | Surge labels                                                                  |
| `seeded`                                 | BOOL                               | Seed vs real venue                                                            |
| `neighborhood`                           | TEXT                               | Launch neighborhood (Capitol Hill, Belltown, …)                               |
| `inventory_source`                       | TEXT                               | `curated-seed` (launch 33) or `osm` (comprehensive Seattle catalog)           |
| `claim_verified`                         | BOOL                               | True only when a `venue_claims` row is `verified` (optional `20260912000000`) |
| `owner_email_domain`                     | TEXT                               | Optional host for self-serve claim verify (`20260912120000`)                  |
| `website`                                | TEXT                               | Public site; host used for domain-match claims                                |
| `dress_code`                             | ENUM                               | casual, smart_casual, upscale, formal, etc.                                   |
| `cover_charge_cents`                     | INT                                |                                                                               |
| `accessibility_features`                 | TEXT[]                             | GIN-indexed                                                                   |
| `indoor_outdoor`                         | ENUM                               | indoor, outdoor, both                                                         |
| `hours`, `integrations`                  | JSONB                              |                                                                               |
| `created_at`, `updated_at`, `deleted_at` | TIMESTAMPTZ                        |                                                                               |

**Indexes:** GIST on `geom`, score indexes, category/city, accessibility GIN.

**Realtime:** Yes. Score refreshed by `pulses_refresh_venue_intelligence` trigger.

### `venue_signals`

Versioned VenueSignal snapshot (`venue-signal.v1`). Client engine is source of truth; `refresh_venue_signal(venue_id)` writes a row for fan-out.

| Column                                        | Notes                           |
| --------------------------------------------- | ------------------------------- |
| `venue_id`                                    | PK, FK → venues                 |
| `model_configuration`                         | JSONB version + decay + 30s SLA |
| `energy_score`, `confidence`, `trend`         | Unified live score              |
| `freshness_minutes`, `source_mix`, `friction` | Worth-going inputs              |
| `computed_at`                                 | TIMESTAMPTZ                     |

### `scout_applications` / `scout_profiles`

Scout MVP. Reputation is corroboration quality, not report volume.

### `arrival_watches`

Post-Go arrival window + mismatch correction.

### `venue_wait_times`

ML wait-time snapshots.

| Column                       | Notes          |
| ---------------------------- | -------------- |
| `venue_id`                   | FK → venues    |
| `estimated_minutes`          | 0–240          |
| `confidence`                 | low, med, high |
| `sample_size`, `computed_at` |                |

### `venue_live_reports` / `venue_live_aggregates`

Crowdsourced live intel with 30-minute rollup per venue.

Report types: `wait_time`, `cover_charge`, `music`, `crowd_level`, `dress_code`, `now_playing`, `age_range`.

**Realtime:** Both tables published.

---

## Social

### `pulses`

Geo-anchored posts at venues. Expire after 90 minutes.

| Column                        | Type        | Notes                                                                    |
| ----------------------------- | ----------- | ------------------------------------------------------------------------ |
| `id`                          | UUID        | PK                                                                       |
| `user_id`                     | UUID        | FK → profiles                                                            |
| `venue_id`                    | UUID        | FK → venues                                                              |
| `crew_id`                     | UUID        | No FK yet                                                                |
| `photos`                      | TEXT[]      | Up to 3                                                                  |
| `video_url`, `video_*`        | various     | Video metadata (max 50 MB)                                               |
| `energy_rating`               | ENUM        | dead, chill, buzzing, electric                                           |
| `caption`, `hashtags`         | TEXT/TEXT[] | Live reviews require caption (1–280) at the API/app layer                |
| `kind`                        | TEXT        | `pulse` (legacy energy-only) or `review` (live review). Default `pulse`. |
| `location_verified`           | BOOLEAN     | True when GPS was inside check-in radius. Default false.                 |
| `has_body`                    | BOOLEAN     | Generated: caption present after trim                                    |
| `views`, `credibility_weight` | INT/FLOAT   |                                                                          |
| `reactions`                   | JSONB       | Legacy; synced from `pulse_reactions`                                    |
| `created_at`, `expires_at`    | TIMESTAMPTZ | Default expiry: +90 min                                                  |
| `deleted_at`                  | TIMESTAMPTZ | Soft-delete                                                              |

**Migration:** `supabase/migrations/20260909000000_live_reviews.sql`

### `pulse_reports`

Persisted hide/report rows for pulses (MVP). Reporter can insert/select their own rows. Admins via `is_admin()`.

| Column        | Type                      | Notes                                                                      |
| ------------- | ------------------------- | -------------------------------------------------------------------------- |
| `id`          | UUID                      | PK                                                                         |
| `reporter_id` | UUID                      | FK → profiles                                                              |
| `pulse_id`    | UUID                      | FK → pulses                                                                |
| `reason`      | TEXT                      | spam / inappropriate / harassment / misinformation / fake_location / other |
| `details`     | TEXT                      | Optional                                                                   |
| `created_at`  | TIMESTAMPTZ               |                                                                            |
| UNIQUE        | `(reporter_id, pulse_id)` | One report per user per pulse                                              |

**Storage:** `pulse-videos` bucket (public read, owner-folder write).

**Realtime:** Yes.

### `reactions` / `pulse_reactions`

Two reaction models coexist:

| Table             | Model                                                  |
| ----------------- | ------------------------------------------------------ |
| `reactions`       | UUID PK, soft-delete, types: fire/eyes/skull/lightning |
| `pulse_reactions` | Composite PK, syncs to `pulses.reactions` JSONB        |

Prefer `pulse_reactions` for new code. `toggle_pulse_reaction()` handles sync.

### `presence`

Current at-venue state (mutable).

| Column                     | Notes                  |
| -------------------------- | ---------------------- |
| `user_id`, `venue_id`      | FKs                    |
| `lat`, `lng`               |                        |
| `checked_in_at`, `left_at` |                        |
| `visibility`               | everyone, friends, off |

**Realtime:** Yes.

### `check_ins`

Immutable geo-verified visit records.

| Column                                         | Notes                    |
| ---------------------------------------------- | ------------------------ |
| `checked_in_lat/lng`, `distance_from_venue_mi` |                          |
| `source`                                       | geo, manual, crew, event |
| `crew_id`                                      | UUID                     |

**Realtime:** Yes.

### `follows`

User→user or user→venue follows. **Tonight Following + venue Follow reuse this table** (`target_kind = 'venue'`, `target_venue_id`). Soft-delete via `deleted_at`. Do not add `venue_follows`.

| Column                                | Notes               |
| ------------------------------------- | ------------------- |
| `id`                                  | UUID PK             |
| `follower_id`                         | FK → profiles       |
| `target_user_id` OR `target_venue_id` | Exactly one (CHECK) |
| `target_kind`                         | user, venue         |
| `created_at`, `updated_at`            |                     |
| `deleted_at`                          | Soft unfollow       |

**RLS (prod, unchanged):** live rows are selectable (`deleted_at IS NULL` or admin). INSERT requires `auth.uid() = follower_id`. UPDATE/DELETE allow the follower or admin. No new policies.

**Realtime:** Yes.

### `notifications`

| Column                                                      | Notes                                                                           |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `id`                                                        | UUID PK                                                                         |
| `user_id`                                                   | FK → profiles                                                                   |
| `type`                                                      | enum: friend_pulse, pulse_reaction, friend_nearby, trending_venue, impact, wave |
| `pulse_id`, `venue_id`                                      | Optional FKs                                                                    |
| `reaction_type`, `energy_threshold`, `recommended_venue_id` | Optional                                                                        |
| `read`                                                      | BOOL                                                                            |
| `created_at`, `updated_at`                                  |                                                                                 |

Live-pulse fan-out inserts `friend_pulse` rows (service role). No user INSERT policy.

**Realtime:** Yes. Owner SELECT/UPDATE only.

### `push_tokens`

Native APNs/FCM **and** PWA Web Push. Do not add `web_push_subscriptions`.

| Column                                     | Notes                                                |
| ------------------------------------------ | ---------------------------------------------------- |
| `id`                                       | UUID PK                                              |
| `user_id`                                  | FK → profiles                                        |
| `token`                                    | UNIQUE per (user_id, token). Web = Push endpoint URL |
| `platform`                                 | ios, android, **web**                                |
| `device_id`, `app_version`, `last_seen_at` |                                                      |
| `created_at`, `updated_at`                 |                                                      |
| `p256dh`, `auth`                           | Additive Web Push keys (null on native)              |
| `lat`, `lng`, `scope`                      | Additive nearby / followed scope                     |

**RLS (prod, unchanged):** owner-only CRUD (`auth.uid() = user_id`). Native senders skip `platform='web'`. No new policies. Do not reuse leftover `signal_push_subscriptions`.

### `launch_quiet_notices` / `venue_surge_notices`

Rate-limit rows for quiet-night and venue-surge Web Push. The night-coach cron and surge sender write them with the service-role client. `src/` does not read them.

RLS is enabled and there is no policy. That is deny-all for `anon` and `authenticated`. `service_role` bypasses RLS, so the cron still inserts. `20261113230427_security_advisor_function_grants.sql` records that on the table comment. Advisor info `0008_rls_enabled_no_policy` stays for these tables.

### `video_reports`

Moderation queue for video pulses.

Reasons: copyrighted_audio, nsfw, minor_in_frame, harassment, spam, misinformation, other.

---

## Events & Ticketing

### `events`

| Column                          | Notes                                            |
| ------------------------------- | ------------------------------------------------ |
| `venue_id`                      | FK → venues                                      |
| `title`, `description`          |                                                  |
| `starts_at`, `ends_at`          | TIMESTAMPTZ                                      |
| `cover_price_cents`, `capacity` |                                                  |
| `ticket_types`                  | JSONB                                            |
| `status`                        | draft, published, sold_out, cancelled, completed |

`events` has no owner column. Authenticated INSERT is limited to a verified claimant or `venue_staff` row for `venue_id`, or `is_admin()`. Guests can still read rows.

### `venue_staff`

Maps users to venue roles. **Note:** migrations define conflicting role enums — reconcile before production.

| Migration        | Roles                |
| ---------------- | -------------------- |
| `20260417000003` | owner, admin, staff  |
| `20260417000007` | admin, door, manager |

### `venue_claims`

Server source of truth for venue inbox access (`20260910140000`). Unique `(venue_id, user_id)`.

| Column                    | Notes                                         |
| ------------------------- | --------------------------------------------- |
| `venue_id`                | FK → venues                                   |
| `user_id`                 | FK → profiles                                 |
| `status`                  | `pending` \| `verified` \| `rejected`         |
| `evidence`, `notes`       | Claimant text; admin notes on reject          |
| `work_email`              | Optional work address for domain-match verify |
| `work_email_confirmed_at` | Set when domain-match RPC verifies            |
| `reviewed_at`             | Set when verified/rejected                    |

RLS: claimant reads own rows and inserts/updates **pending** only. `is_admin()` can do all. Inbox unlocks on `verified` or a `venue_staff` row. Guests and signed-in users read claimed venue ids from `venue_claim_badges` (column `venue_id` only). That view is `security_invoker` and selects non-deleted `venues` where `claim_verified` is true, so `venues` RLS applies. It does not read `venue_claims`, and there is no public `venue_claims` SELECT policy. Evidence, user ids, notes, and work emails stay on the claim row.

Self-serve verify: `try_verify_venue_claim_by_email_domain(claim_id)` — session email must equal `work_email` and the domain must match `website` host or `owner_email_domain`. Mismatch stays `pending`. Never verifies from pending alone.

`venues.claim_verified` + `venue_claim_badges` are **already on prod**. `20260912120000` does not recreate them. `20261113170000_venue_claim_badges_security_invoker.sql` replaces the view with `WITH (security_invoker = true)` after merge. Do not re-apply `20260912000000`.

Pulse create rate limits (same migration): max **5** pulses per user per **10 minutes**, and **1** per user+venue per **2 minutes**. Enforced by `pulses_enforce_rate_limit` + `assert_pulse_rate_limit`. Clients cannot bypass.

### `pulse_reports` (queue columns)

Existing hide/report table plus `status` (`pending` \| `reviewed` \| `actioned` \| `dismissed`) and `reviewed_at`.

### `venue_payout_accounts`

Stripe Connect state (1:1 with venue).

### `tickets`

| Column                             | Notes                                           |
| ---------------------------------- | ----------------------------------------------- |
| `event_id`                         | FK → events                                     |
| `user_id`                          | FK → auth.users                                 |
| `status`                           | pending, paid, refunded, transferred, cancelled |
| `stripe_payment_intent`            | UNIQUE                                          |
| `qr_code_secret`                   | HMAC-signed QR                                  |
| `scanned_at`, `scanned_by_user_id` | Door scan                                       |

### `reservations`

| Column                                    | Notes                                                       |
| ----------------------------------------- | ----------------------------------------------------------- |
| `venue_id`, `user_id`                     | FKs                                                         |
| `party_size`, `starts_at`, `ends_at`      |                                                             |
| `status`                                  | requested, confirmed, seated, cancelled, no_show, completed |
| `deposit_cents`, `deposit_payment_intent` |                                                             |

### `stripe_webhook_events`

Idempotency ledger for Stripe webhooks. Service role only.

RLS is enabled and there is no policy. That is deny-all for `anon` and `authenticated`. The webhook handler uses the service-role key, and `service_role` bypasses RLS. `20261113230427_security_advisor_function_grants.sql` records that on the table comment. Advisor info `0008_rls_enabled_no_policy` stays for this table.

---

## Safety Kit

### `emergency_contacts`

| Column                     | Notes         |
| -------------------------- | ------------- |
| `user_id`                  | FK → profiles |
| `name`, `phone_e164`       | E.164 format  |
| `verified_at`              |               |
| `preferred_contact_method` | sms, push     |

### `safety_sessions`

| Column                            | Notes                                        |
| --------------------------------- | -------------------------------------------- |
| `kind`                            | safe_walk, share_night, panic                |
| `state`                           | armed, active, completed, alerted, cancelled |
| `destination_venue_id`            | FK → venues (optional)                       |
| `contacts_snapshot`               | JSONB                                        |
| `last_ping_at`, `expected_end_at` |                                              |

### `safety_pings`

Location breadcrumbs per session. Purged after 30 days.

### `trusted_rides`

Uber/Lyft ride tracking linked to safety sessions.

### `contact_verification_codes`

OTP hashes for contact verification. Service role writes only.

### `safety_audit`

Alert/panic audit log.

---

## AI Concierge

### `concierge_sessions`

| Column                                                          | Notes           |
| --------------------------------------------------------------- | --------------- |
| `id`                                                            | TEXT PK         |
| `user_id`                                                       | FK → auth.users |
| `total_input_tokens`, `total_output_tokens`, `total_cost_cents` |                 |
| `model`, `metadata`                                             | JSONB           |

### `concierge_messages`

| Column                                 | Notes                   |
| -------------------------------------- | ----------------------- |
| `session_id`                           | FK → concierge_sessions |
| `role`                                 | user, assistant, tool   |
| `content`                              | JSONB                   |
| `tool_name`, `tokens_in`, `tokens_out` |                         |

### `concierge_plans`

Saved plan artifacts with `plan_json` JSONB and `accepted` flag.

---

## Creator Economy

### `creator_profiles`

| Column                 | Notes                    |
| ---------------------- | ------------------------ |
| `user_id`              | PK, FK → auth.users      |
| `handle`               | UNIQUE                   |
| `tier`                 | creator, verified, elite |
| `total_earnings_cents` |                          |
| `payout_account_id`    | Shared Stripe infra      |

### `referral_codes`

| Column                                                  | Notes           |
| ------------------------------------------------------- | --------------- |
| `code`                                                  | PK (6–8 char)   |
| `creator_user_id`                                       | FK → auth.users |
| `venue_id`                                              | Optional scope  |
| `discount_cents`, `max_uses`, `uses_count`, `is_active` |                 |

### `referral_attributions`

Links referral codes to ticket/reservation purchases. No client writes.

### `creator_payouts`

Periodic payout records with Stripe transfer IDs.

### `creator_verification_requests`

Creator application review queue.

---

## Entity relationships

```mermaid
erDiagram
    auth_users ||--o| profiles : extends
    auth_users ||--o{ tickets : owns
    auth_users ||--o{ reservations : books
    auth_users ||--o| creator_profiles : creator

    profiles ||--o{ pulses : posts
    profiles ||--o{ check_ins : visits
    profiles ||--o{ follows : follows
    profiles ||--o{ notifications : receives
    profiles ||--o{ emergency_contacts : safety

    venues ||--o{ pulses : hosts
    venues ||--o{ events : schedules
    venues ||--o{ presence : current
    venues ||--o{ reservations : tables
    venues ||--o| venue_live_aggregates : rollup

    events ||--o{ tickets : sold
    pulses ||--o{ pulse_reactions : reactions

    safety_sessions ||--o{ safety_pings : tracks
    concierge_sessions ||--o{ concierge_messages : contains
    referral_codes ||--o{ referral_attributions : attributes
```

---

## Realtime publication

Tables in `supabase_realtime` publication:

| Tables                                                           |
| ---------------------------------------------------------------- |
| `pulses`, `presence`, `venues`                                   |
| `reactions`, `check_ins`, `follows`, `notifications`             |
| `venue_live_reports`, `venue_live_aggregates`, `pulse_reactions` |

Subscribe from the client via `use-realtime-subscription` or Supabase Realtime channels.

---

## RLS overview

Full policies live in `20260329000002_rls_policies.sql` and `20260417000002_rls_policies_enforcement.sql`.

| Pattern           | Example                                                                                            |
| ----------------- | -------------------------------------------------------------------------------------------------- |
| Public read       | `venues`, `pulses` (non-deleted)                                                                   |
| Owner write       | `profiles`, `pulses`, `check_ins`                                                                  |
| Owner read/write  | `notifications`, `push_tokens`, `safety_sessions`                                                  |
| Staff read        | `tickets` (via events join), `reservations`                                                        |
| Admin bypass      | `is_admin()` function checks `SUPABASE_ADMIN_EMAILS`                                               |
| Service role only | `stripe_webhook_events`, `launch_quiet_notices`, `venue_surge_notices`, referral writes, cron jobs |

`stripe_webhook_events`, `launch_quiet_notices`, and `venue_surge_notices` keep RLS on with zero policies. API roles see no rows. `service_role` bypasses RLS.

Flagged public functions in `20261113230427_security_advisor_function_grants.sql` use `SET search_path = ''`. PostGIS stays in `extensions`; those functions do not call it. `get_live_venue_intelligence` already uses `search_path = public, extensions`.

Security-definer functions the app calls keep `EXECUTE` for that role:

| Function                                           | Who calls it                                             | `EXECUTE` kept          |
| -------------------------------------------------- | -------------------------------------------------------- | ----------------------- |
| `get_live_venue_intelligence(integer)`             | Map, including guests (`src/lib/supabase-api.ts`)        | `anon`, `authenticated` |
| `venue_here_now_count(uuid)`                       | Map hover, including guests (`src/lib/data/presence.ts`) | `anon`, `authenticated` |
| `venue_here_now_friends(uuid)`                     | Signed-in here-now names                                 | `authenticated`         |
| `assert_pulse_rate_limit(uuid, uuid)`              | Signed-in pulse create                                   | `authenticated`         |
| `assert_pulse_reply_rate_limit(uuid, uuid)`        | Signed-in replies                                        | `authenticated`         |
| `toggle_pulse_reaction(uuid, pulse_reaction_type)` | Signed-in reactions                                      | `authenticated`         |
| `try_verify_venue_claim_by_email_domain(uuid)`     | Signed-in claim verify                                   | `authenticated`         |

`get_live_venue_intelligence` and `venue_here_now_count` do not require `auth.uid()`. Guests call them, and they return venue fields or a count. `assert_pulse_rate_limit`, `assert_pulse_reply_rate_limit`, and `try_verify_venue_claim_by_email_domain` reject a missing or mismatched `auth.uid()`. `toggle_pulse_reaction` raises when `auth.uid()` is null. `venue_here_now_friends` returns rows only when `auth.uid()` is set.

Functions the app does not call (`calculate_venue_pulse_score`, `calculate_venue_score_velocity`, `enforce_pulse_reply_rate_limit`, `pulse_agree_count`, `pulse_reply_rate_limit_violation`, `refresh_venue_intelligence`, `refresh_venue_intelligence_trigger`, `refresh_venue_live_aggregate`, `refresh_venue_live_aggregate_trigger`, `sync_pulse_reactions`, `sync_venue_claim_verified`) lose `EXECUTE` from `anon` and `authenticated`. Triggers still run. `pulse_agree_count` has no caller under `src/` or `supabase/functions`; agree rows stay readable through `pulse_agrees` (`listAgreesForPulses`). `fetchAgreeCount` is unused and would get a permission error if something called it.

`service_role` keeps `EXECUTE` on these functions. This migration does not `ALTER` `anon`, `authenticated`, `service_role`, or `authenticator`.

Server routes pass the caller's JWT to Supabase so RLS enforces identity. See `api/_lib/auth.ts`.

---

## Known schema caveats

1. **Dual reaction tables** — `reactions` and `pulse_reactions` both exist. Standardize on `pulse_reactions`.
2. **`venue_staff` role drift** — Two migrations define different role CHECK constraints.
3. **`crew_id`** — Referenced on `pulses` and `check_ins` without FK; crews table not yet migrated.
4. **`tickets.venue_id`** — Referenced in migration 7 index but may rely on join via `events.venue_id`.

---

## Related docs

- [Backend Migration](backend-migration.md) — apply migrations, seed, admin access
- [Data Layer](data-layer.md) — how the client reads/writes this schema
- [API Reference](api-reference.md) — server routes that mutate tables
- [PRODUCTION_DATA_PATH](PRODUCTION_DATA_PATH.md) — end-to-end production data flow
