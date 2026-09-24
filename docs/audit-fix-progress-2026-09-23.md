# Verified-fixes audit implementation progress — 2026-09-23

Source: `C:\Users\IKBOLJ0N\Downloads\audit\Bkpro_Final_Verified_Fixes (1).md`.
This file records local code work, not audit sign-off. The audit's completion rule also requires integration, live-environment checks and any affected-data reconciliation.

## Local patches

| Area | Finding IDs | Implemented behavior |
| --- | --- | --- |
| Match/game | G01–G16 | Correlate matchmaking and joins; recover/abandon bot and practice startup by owner operation; reject removed explicit topics; preserve large clock offsets and fixed round deadlines; reconcile reconnect snapshots; retain rematch results; classify cancelled games; preload essential images through a bounded server-coordinated readiness gate; clear tournament data on account change; load additional tournament pages. |
| Accounts/social/community | S01–S16 | Fence auth and account-owned requests; isolate settings; correlate challenges; aggregate multi-session presence and apply follow snapshots; prioritize/paginate user search; avoid chat catch-up gaps and newer-draft deletion; rebuild notification coverage through the old tail on background refresh; freeze uncertain Community report retries; distinguish embedded Community configuration errors from deliberate disabling. |
| Admin/content/platform | A00–A25 | Make the default seed dry-run; fence admin auth; preserve sparse option identity; paginate drafts/imports/revisions and correct import offset; fix session-duration aggregation; align question audit with per-row categories; rebuild the runtime in watch mode; guard editor draft cleanup; commit AI generation plans atomically under an owner operation, lease/reconcile claims and control schedules individually; reject stale AI transitions; make temporary-ban retry expiry stable; expose and repair pending MMR reporting from its canonical receipt; ingest UTC engagement and retention telemetry with coverage/freshness indicators; commit settings atomically under a revision; stage and verify a release-specific runtime; separate tournament and notification workers; show effective ban status; coordinate ranked reset through a cluster-wide epoch, immutable target snapshot, fenced worker checkpoints, archive cutoff and retryable leaderboard reconciliation. |

These are locally verified patches. Some have narrower coverage than the audit's full acceptance criteria: G01–G04 still need live cancellation/cleanup failure tests (G04 account-switch cleanup waits for runtime expiry); G06–G08 need monotonic-clock and delayed-loop/revision tests; G14 needs two real-device cached/cold/failed/decode/reconnect checks before essential-image ranked content is enabled; G15–G16 need browser and concurrent-list tests; S07 needs reconnect reconciliation; S13 needs a real-device visibility/scroll check (refresh caps work at 50 pages and then continues from the new cursor); A01–A05 need a two-node Nakama and live leaderboard reset rehearsal; A15–A16 need a provider-backed crash, lease, billing and cancel race rehearsal before AI activation; A17's audit write remains a separate best-effort effect; A19's unknown-response retry is now owner-scoped and stable, but a server-side discovery sweep for pending receipts is still needed; A20 requires live sign-in/return telemetry comparison and cannot reconstruct historical sessions; A21–A22 need a deployed two-admin conflict test; A23 needs a disposable-stack release/migration/rollback rehearsal; A24 needs a deployed timeout/lag measurement. Do not mark those findings closed based solely on this file.

## Further repair required

The 58 requested functionality findings have local patches. They still require the live acceptance work noted above before audit closure or a claim of full production functionality.

G17–G18 (editorial question explanations and difficulty supply) are deferred at the user's request; they are not counted as app-functionality repairs.

## Verification and data limits

- Client and admin production builds and lint passed. Client Node tests and admin Vitest passed locally.
- Server build/type-check and Node tests passed locally. PostgreSQL-dependent tests in the general suite were skipped unless a disposable database URL was configured; targeted PostgreSQL tests were run separately. No live Nakama/browser two-node acceptance was run.
- `npm run db:seed` validated 1,119 source questions and made no database changes. `npm run questions:audit` reported 930 missing explanations and 182 instruction-only explanations; no questions were modified. The audited inventory has zero easy questions.
- Both Compose files parse and include separate tournament and notification cron services. Shell syntax and an isolated worker-routing test passed. No production deployment was performed.
- A disposable local PostgreSQL 16 database applied migration 093 and exercised the audited settings save: two keys committed together, same-operation retry returned its receipt, stale revision was rejected, and a failure on the second key rolled back the first key, revision and audit rows. No deployed database was changed.
- Disposable PostgreSQL 16 tests exercised migration 094's ping deduplication, session gaps, match backfill and cohort refresh, and migration 095's atomic AI batch/schedule creation, replay and conflict handling. Historic sessions remain unknowable. AI execution remains gated pending provider-backed crash/recovery validation.
- Disposable PostgreSQL 16 exercised migration 097's concurrent start exclusion, storage write barrier, frozen target set, old-epoch tournament bonus voiding, lease fencing, atomic rollback/retry after an injected batch failure, projection completion gate, and retained archive visibility after an old replay. The runtime projection test injected a leaderboard outage and retried the original target. This is local evidence, not the audit's two-node live acceptance.
