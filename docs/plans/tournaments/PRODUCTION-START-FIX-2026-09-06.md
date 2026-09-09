# Production tournament start failure — 2026-09-06

The reported Championship (`b7f53a27-5eb3-40de-8c83-f6245463411d`) failed to start and subsequent requests returned PostgreSQL `25P02` (transaction aborted). This was a real production defect, not a presentation issue or a reason to wipe the database.

## Cause and evidence

Tournament start, scheduled start, editing, seed shuffle and best-of repair issued separate `BEGIN`, query and `COMMIT`/`ROLLBACK` calls through Nakama. Those calls use a shared database pool and do not guarantee the same connection. Some writes were therefore committed individually while other connections retained open or aborted transactions. The earlier test doubles incorrectly assumed all SQL calls shared one transaction.

The first captured start error was `tournaments_registered_count_capacity_check` during bot insertion, followed by an underfilled registered-entrant count. The event reached 32 total entrants with one incorrectly active participant and no bracket. PostgreSQL activity showed an aborted connection and another connection holding a transaction lock. Subsequent tournament reads inherited `25P02` errors. The implementation of Nakama's [SQL functions in v3.21.1](https://github.com/heroiclabs/nakama/blob/v3.21.1/server/runtime_javascript_nakama.go#L529) confirms that each call uses the database pool.

## Fix

- Migration `049_atomic_tournament_start.sql` adds `initialize_tournament_bracket`. One PostgreSQL call locks the event and entrants, validates the roster, writes all seeds/participant states and matches, and changes the event to `in_progress`. Any failure rolls that entire operation back on the same connection.
- Bracket generation prepares its complete plan before writing. An incomplete existing pre-start bracket produces an explicit recovery error rather than false success.
- Manual/scheduled starts and the affected admin edit operations share an event-specific runtime lease. Separate session transaction commands were removed from these tournament paths. Shuffle now updates its seeds in one statement.
- Existing status/permission checks, bot policy, schedules, best-of configuration, progression and reward behavior remain in force.

This fix covers the tournament paths involved in the incident. Separate transaction-command usage still exists in other features such as challenges, seasons and payments; audit those independently before extending those features. Do not describe the entire application's SQL transaction model as fixed.

## Verification

- The new regression failed on the previous implementation's unpinned `BEGIN`.
- Full server run: **267 passed, 15 opt-in tests skipped**, zero failures. Existing bracket, contested-series, recovery, reward and admin outcome assertions remain covered with updated SQL boundary adapters.
- Explicit PostgreSQL run: **6 passed**, including rollback after participant writes, retry on a healthy pooled connection, two concurrent starts yielding one bracket, complete 128-entrant/254-row creation, stale-roster protection and paused-state protection. Test tables/functions were isolated in an owned schema and removed afterward.
- Live VPS verification used the actual admin **Start now** button and its confirmation for the reported event. The response succeeded with 32 participants. Read-only diagnostics reported `in_progress`, 62 matches, 15 completed bot pairings, one ready pairing and 46 pending rows. A repeated start returned `alreadyStarted: true`. There were no browser JavaScript errors or failed admin requests in that check.
- This verifies real production startup and diagnostics, not completion of a human tournament match or a new 128-client load test.

Evidence: ignored `logs/tournament-pool-before.log`, `logs/tournament-atomic-full-server.log`, `logs/tournament-atomic-sql-final.log` and `logs/tournament-atomic-vps-live.log`.

## Deployment and repair

Backend hotfix source/artifacts: `/home/quizup/releases/bk-tournament-fix-20260906-01`. The active backend bind mount remains `/opt/quizup/beneficial-knowledge/server/build`. Frontend images remain `bk-client:20260906-02` and `bk-admin:20260906-02` from the earlier release.

Backup before remediation: `/home/quizup/deploy-backups/bk-tournament-20260906-01/database.dump`, verified with `pg_restore -l`, and the previous backend `build/` directory. Only migration 049 was applied; the old migration list was not replayed. Scheduled maintenance was stopped during repair and restarted afterward. Nakama was restarted to load the fix and clear the affected connection pool. School services and standalone database/Redis containers were not restarted.

Repair restored the reported event's one prematurely active participant to registered, guarded by pre-start event status and absence of all bracket rows. Its participant counter was reconciled, preserving all 32 entrants. The user authorized deleting conflicting data, but no deletion of tournaments, accounts or questions was necessary.

Migration 049 was also applied to the local WSL database. Local source/build files are updated; the local Nakama process was not restarted during this production repair and needs a normal safe reload before testing the new runtime through local HTTP/WebSockets.

The previous runtime backup is retained, but restoring it would reintroduce this transaction defect. Prefer a forward correction if further issues arise. The original September 6 deployment rollback also predates this fix; read this incident note before using it.
