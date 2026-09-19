# Application database migrations

Use Node 24 (`.nvmrc`) and the locked server dependencies. Run Nakama's own core migrations first, then `npm --prefix server run db:migrate` with `DATABASE_URL` (or `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`). Build the server from the same release and start it only after application migration succeeds. Rebuild the migration image for each release with `docker compose -f <compose-file> build app-migrations` (or deploy with `up --build`). Dev, production and WSL Compose enforce this ordering; the restored beta stack runs application migrations before Nakama.

The runner holds a PostgreSQL session advisory lock across the entire operation. `app_schema_migrations` records canonical LF SHA-256 checksums, state and timestamps. Already applied migrations are verified and skipped, including migrations that historically reset sticker data. Never edit an applied migration: add a new forward migration. `npm --prefix server run db:check` verifies completion. Nakama startup requires the compiled release's migration manifest and fails if its ledger is missing, incomplete or mismatched. Health checks report the same readiness and a build version containing the Git revision (or `BUILD_REVISION`).

## Existing databases without a ledger

An application schema without ledger history is refused, even if it appears complete. The runner never guesses historical application from table names or replays old data-changing migrations. Take a backup and establish the exact last deployed migration from deployment records and schema inspection. In particular, verify historical data migrations against release evidence; a schema fingerprint cannot prove their effects.

1. Prepare a review file, naming the exact verified boundary, for example:
   `node server/scripts/migrate.cjs --prepare-baseline 064_progression_runtime_delivery.sql --output /secure/path/baseline.json`
   Use the actual filename present in this release; the command requires an exact match.
2. Review the migration/checksum list against deployment history and inspect the database. Fill `verifiedRelease`, `verifiedBy`, and `evidence` in the JSON with the supporting release and verification details. Do not move the boundary forward to bypass work that has not run.
3. Run `node server/scripts/migrate.cjs --baseline-proof /secure/path/baseline.json`. This only records the baseline. It requires an unchanged schema fingerprint (columns, constraints, functions and indexes) and exact checksums. Preserve the reviewed file with deployment evidence.
4. Run the normal migration command to apply later migrations, then `--check`, rebuild and start Nakama.

If historical deployment evidence is unavailable, reconcile the database explicitly before baselining. Local restored snapshots follow the same workflow; their age is not sufficient evidence.

## Failure recovery

Ordinary migrations and their completion receipts commit in one transaction. A failure rolls back the SQL and records a failed attempt; rerun after fixing the underlying cause. A process dying before commit leaves a retryable `applying` receipt.

Migration 051 uses `CREATE INDEX CONCURRENTLY`, which PostgreSQL forbids inside a transaction. It runs outside a transaction under the same session lock. An interrupted or failed attempt stops subsequent deployment until inspected. Then use `--retry-nontransactional 051_notification_inbox_cursor.sql` with the exact filename from the ledger. The runner removes an invalid index from that attempt, retries and verifies PostgreSQL marks the index valid. Future nontransactional operations need an explicit recovery implementation.

## Verification and workers

CI rehearses a fresh UTF-8 PostgreSQL database using Nakama 3.21.1, verifies a no-op rerun, runs real SQL reliability tests, then starts the actual runtime and drives two-client queue and tournament checks. Test databases must be disposable; live runtime fixtures create and remove accounts and tournament data.

AI generation runs in its own Compose worker, separate from tournament deadline maintenance. Starting the worker does not enable the database feature flag; disabled AI remains disabled. Tests do not call external AI providers.
