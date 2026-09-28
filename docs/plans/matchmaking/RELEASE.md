# Competition release rehearsal and rollback

This is a local verification and future operator checklist. No deployment, push, production configuration change, rating reset, or season activation is authorized or performed by this implementation. Keep Nakama at **3.21.1** for the initial release.

Recorded local results and artifact hashes are in [VERIFICATION.md](VERIFICATION.md) and [release-manifest.json](release-manifest.json). The checkboxes below remain the checklist for a future release against its actual backup, configuration and workload; local rehearsal does not mark production gates complete. Match client and server protocol versions before opening admissions.

## Compatibility boundary

Migration `102_rating_policy_qualification.sql` is additive. It must remain installed after any application rollback. It adds topic rating policies/versioning; explicit tournament qualification and game-rating settings; qualification snapshots, qualifier/reserve rows and an outbox; frozen tournament rating-category graphs; competition-point balances/grants; and persistent `tiebreak_pending` replay bookkeeping. Existing topics receive explicit `global` policy, existing events preserve legacy MMR placement rewards and no overtime, and new topics/events use the new defaults. Migration does not reset historical ratings or create a new season.

New matches freeze `ratingPolicy` (version, mode, global/topic flags, category, season, formula and forfeit multiplier). The current season is `legacy-v1`, formula `fixed-30-v1`. Paired rating writes and their `effect_receipts` (`ranked:<matchId>`) commit together. Receipts carry the frozen policy, scope effects, opponent, result, application time and qualification eligibility. The affected `player_data/global_mmr` and `player_data/category_mmr` records accumulate `qualification` history; old history is not invented or backfilled. `accepted_match_results.input` preserves accepted completion state and its original completion clock for recovery. Legacy intents without a policy retain their legacy rules.

**An old application cannot safely replay new accepted policy intents or receipts.** Once new admissions have occurred, rollback means disabling admissions while retaining this compatible completion/recovery reader, or deploying a corrected build with the same reader. Restoring the old image and asking it to settle outstanding new games is not a rollback option. Never delete receipts, reset their keys, drop the new tables, undo qualification snapshots, or recalculate completed MMR under old rules.

## Local rehearsal

- [ ] Use an isolated UTF-8 PostgreSQL database with native Nakama core migrations and the full application migration chain. A SQL_ASCII database is unsuitable for the existing emoji/notification schema. Never point rehearsal commands at existing application data.
- [ ] Record the prior app image/artifact, runtime configuration, application migration ledger/checksums, database backup and restore procedure. Rehearse restoring into a separate database; a backup file alone is insufficient evidence.
- [ ] Preserve the source database encoding and locale when creating the restore target. This rehearsal uses UTF8 with `C` locale; the disposable cluster's SQL_ASCII default fails emoji length constraints and is not a valid restore target. Verify restore exit status and row counts as well as migration checksums.
- [ ] Run the application migrator and checksum verification against the isolated database:

  ```sh
  DATABASE_URL="$REHEARSAL_DATABASE_URL" node server/scripts/migrate.cjs
  DATABASE_URL="$REHEARSAL_DATABASE_URL" node server/scripts/migrate.cjs --check
  ```

- [ ] Build server/client/admin, run the required tests/lint checks, and run SQL tests with `TOURNAMENT_SQL_TESTS=1` and `TOURNAMENT_TEST_DATABASE_URL`. Admin content SQL tests require a separate database whose name contains `admin_verify` or `admin_test`, supplied through `ADMIN_WORKSPACE_DATABASE_URL`.
- [ ] Verify effective Nakama configuration, including `rev_precision: true`, `rev_threshold: 0`, the small physical-ticket cap and the intended processing interval. Do not infer effective values from a YAML file if command-line overrides are present.
- [ ] Test actual native 3.21.1 query parsing and pairing, strict multi-topic choices, mutual rating windows, cancelled allocation races and simultaneous sockets. Unit mocks do not establish native query compatibility or capacity.
- [ ] Rehearse interruption after acceptance and before each settlement effect, then recovery using both legacy and newly frozen policies. Confirm one paired MMR change, one progression source, one tournament report and original completion/activity timestamps.
- [ ] Verify regulation plus all three overtime blocks, final draw presentation, frozen archived-category events, explicit tied-fixture replay, fresh question exclusion and exhausted replay limits. Each replay consumes a new series ordinal; no seed-based winner is permitted.
- [ ] Verify ranks 99/100/101, exclusion before ranking, absent topic rating with high global rating, simultaneous check-in, ordered reserve promotion and 100 humans in 128 slots with 28 byes. Confirm new competition-point awards never change MMR and legacy promised rewards remain payable.
- [ ] Exercise inbox delivery retries and mocked Telegram sent/rate-limited/uncertain outcomes. Do not send real rehearsal notifications. Keep the Telegram token and identity records out of copied fixtures/logs.

## Staged activation

1. Choose a maintenance window away from published qualification cutoff/check-in deadlines and tournament starts. Publish any necessary schedule change before entry/rules become frozen. Qualification uses the **actual committed database snapshot**, not a reconstruction of historical ratings at the scheduled time. `scheduled_at`, `captured_at` and `database_snapshot` disclose this distinction. A delayed job must not be represented as an on-time snapshot.
2. Disable new admissions before enabling new writers. The sparse `game_config` flag is `competition_admissions_enabled`; absent means `true`. An explicit JSON boolean `false` blocks new logical competitive searches, native ticket admission/allocation, new tournament creation and fresh qualification snapshots. The flag bypasses runtime config caching. It preserves existing result reads, accepted completion recovery, frozen qualifier check-in/finalization and notification delivery.
3. The compatible application must already understand this flag for it to be effective. An older pre-release binary does not gain a drain switch merely because the database has a new key. For the first transition, use the existing app's proven maintenance/admission controls or finish active play in the maintenance window before restarting it. Verify rejection at the actual public admission boundary.
4. Apply migration102 after backup verification and install the compatible reader/writer build while admissions remain disabled. Verify schema readiness and old frozen events/intents before opening traffic. Do not run mixed old/new writer instances against the same accounts.
5. Review existing explicit-global categories as a legacy-compatible starting point. Approve the intended global topic allowlist, keep learning topics learning-only, and check inherited policy/source labels. Policy edits affect fresh admissions; previously frozen matches and tournaments retain their promised graph/rules.
6. Enable admissions for the controlled verification cohort, using the same protocol on client and server. Check learning/topic/global scopes, provisional matching, explicit bot play, old-client rejection/recovery and tournament list/detail/admin agreement. This flag is a global gate, not a built-in cohort router; cohort restriction requires the deployment's existing access control.
7. Expand only after native integration and representative load gates pass. Record hardware, actual session/match counts, topic distribution, queue-age percentiles, mutually valid opportunity latency, pass time, CPU/memory, packet sizes, receipt backlog and generator limits. Local unit/browser success is not evidence of 2,500/5,000-match or 10,000-session capacity.

Example flag operation for a **rehearsal database only**:

```sql
INSERT INTO game_config(config_key, config_value)
VALUES ('competition_admissions_enabled', 'false'::jsonb)
ON CONFLICT(config_key) DO UPDATE SET config_value=EXCLUDED.config_value;
```

Re-enable only with the JSON boolean `true` after verifying all gates. Do not delete the flag as a substitute for an audited explicit change.

## Drain and rollback gate

- [ ] Set admissions false and verify fresh searches, ticket additions/allocation, event creation and manual/automatic fresh snapshots are rejected/deferred. An already accepted allocation can still finish racing the flag change; observe ownership until quiescent.
- [ ] The flag does **not** stop existing tournament fixture ready/start paths, practice or friend games. Finish those active events/games or use a separately verified scheduling/admission control; do not claim the system is drained from the flag alone. Never freeze an in-flight game clock and count it as completed.
- [ ] Keep the compatible runtime and its scheduled maintenance running while accepted completions, paired effects, progression and bracket reporting settle. Never stop recovery to make backlog graphs look empty. Do not manually mark pending rows complete.
- [ ] Check live Nakama match counts and server-owned account states as well as durable SQL backlog. A pending ready fixture is different from a live match. Inspect `player_state/game_state` allocations against live match IDs and allow leases/owned cancellation to resolve; never bulk-clear owners.
- [ ] Require zero active games/allocations and zero unresolved accepted completions before restart. Investigate progression `review_required`, tournament `tiebreak_pending`, stale reports and receipt errors explicitly. Do not bypass ties or manufacture winners to drain.
- [ ] Retain schema102, qualification versions/rows, notification outbox states, progression sources and effect receipts through rollback. Preserve legacy promised prize policy alongside new competition-point grants.
- [ ] If reverting UI/queue behavior, keep the compatible recovery reader and admissions disabled until new-format intents are settled and the corrected application has been verified. An old incompatible binary is still unsafe if any new-format recovery can be invoked.
- [ ] Restart only this application's runtime after these checks. Verify reconciliation/read APIs and frozen tournament resume before deliberately re-enabling admissions. Database restore to an earlier point loses accepted results and is a separate recovery decision, not routine code rollback.

Useful read-only queries against the rehearsal database (also suitable for an operator's separately authorized monitoring session):

```sql
SELECT name, status FROM app_schema_migrations
WHERE name LIKE '102_%';

SELECT count(*) AS pending, min(accepted_at) AS oldest
FROM accepted_match_results WHERE NOT completed;

SELECT status, count(*) FROM progression_sources
WHERE status IN ('pending', 'review_required') GROUP BY status;

SELECT status, count(*) FROM tournament_matches
WHERE status IN ('ready', 'in_progress', 'tiebreak_pending') GROUP BY status;

SELECT tournament_id, version, scheduled_at, captured_at,
       captured_at-scheduled_at AS capture_delay, candidate_count, finalized_at
FROM tournament_qualification_snapshots ORDER BY captured_at DESC LIMIT 20;

SELECT telegram_status, count(*) AS total,
       count(*) FILTER (WHERE delivered_at IS NULL) AS inbox_pending
FROM tournament_qualification_outbox GROUP BY telegram_status;

SELECT count(*) AS new_policy_rating_receipts FROM storage
WHERE collection='effect_receipts' AND key LIKE 'ranked:%'
  AND value ? 'ratingPolicy';
```

Notification delivery is independent of qualification acceptance. Ordinary players can read/check in only as their authenticated identity. Admin qualification inspection requires admin access; snapshot/finalize/retry and tied-fixture replay require super-admin and mutation audit. Inbox entries remain durable when push is disabled, lacks a verified Telegram identity, is quiet-hours suppressed, or the provider is unavailable. Telegram dispatch is bounded, observes existing push/category preferences, and marks an ambiguous request `uncertain` before sending; only confirmed rate limits are automatically retried. The normal admin retry action retries undelivered inbox work, not ambiguous Telegram sends. Check-in remains available from the app regardless of push outcome.

Admin datetime inputs are converted from the administrator's local zone to ISO UTC; database due checks use `timestamptz`/server time. Client local date formatting is presentation only: eligibility and check-in availability come from the server. Qualification requires the published season, games/activity and tracked opponent rules; qualifying history counts engaged two-human natural games with at least three questions and valid answers from both players on at least 80% of played questions. Opponent tracking is capped at 64 and the published tie-order labels that bounded count. New history needs time to accumulate before a top-100 event can be populated honestly.
