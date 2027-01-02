# Backup and Restore

Pulse does not run its own backup workflow. There is no `backup.yml`, no nightly `pg_dump`, and no `pulse-backups` S3 bucket.

## What exists

| Asset                                      | What actually backs it up                           | Owner |
| ------------------------------------------ | --------------------------------------------------- | ----- |
| Supabase Postgres (`xeldqwhztcnnvazmshzh`) | Supabase built-in daily backups on the project plan | Kyle  |
| Supabase Auth users                        | Same Postgres backup (`auth` schema)                | Kyle  |
| Supabase Storage objects                   | Supabase Storage, not a separate Glacier lifecycle  | Kyle  |
| App repo                                   | GitHub                                              | Kyle  |
| Migrations                                 | Git (`supabase/migrations/`)                        | Kyle  |

Point-in-time recovery (PITR) is **not** turned on. Enabling it, and any longer retention, is a Kyle decision. Do not document or script a PITR restore as if it were available.

## Restore

1. Open the Supabase dashboard for project `xeldqwhztcnnvazmshzh`.
2. Database → Backups.
3. Restore a daily backup only with Kyle's OK. A restore replaces the database.

There is no logical dump in this repo to download, and no GitHub Action that uploads one.

## After a restore

Run the checks in [runbooks/data-loss.md](runbooks/data-loss.md) that still match the live schema (`pulses`, `venues`, foreign keys). Skip anything that mentions `ops_metrics_snapshots`, an S3 bucket, or PITR until those exist.

## Drill

Until PITR is enabled, the drill is: confirm a daily backup is listed in the Supabase dashboard, and record the newest backup time. Do not restore production as a drill.
