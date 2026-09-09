# Local reliability work — September 8, 2026

User direction: work alone, sequentially. All changes and verification stay in WSL. No deployment or VPS database mutation is authorized for this development pass; production promotion comes after the local work.

## Root cause and changes

Nakama SQL methods use a shared pool. Separate BEGIN/COMMIT/ROLLBACK calls cannot own one transaction. The tournament hotfix already removed that pattern there. The remaining four feature paths now use atomic SQL statements:

- Challenge accept/decline share a per-challenge lease through match creation. Challenge status and its inbox read-state commit in one CTE. Duplicate acceptance returns the stored match. A busy acceptor leaves the challenge pending and releases the lease. Expiry comes from PostgreSQL instead of parsing a Goja timestamp. Failed persistence discards only the unused, unjoined challenge runtime; realtime transport failure does not undo an acknowledged acceptance.
- Manual donation completion atomically commits one status transition and one receipt. Repeated confirmation cannot duplicate the receipt. Telegram Stars invoices require the verified Stars path.
- Stars confirmation uses an expiring lease instead of leaving a row indefinitely in processing. A legacy processing row can retry verification after a crash. Failed/refunded rows no longer return a false success. Completion and receipt are atomic; the existing provider/payment-id unique index prevents replay across donations.
- Stars verification binds the payer, amount, invoice transaction type and parsed invoice donation/user identity. Missing identity/payload is rejected. This uses the actual invoice JSON created by this app. Reference: [Telegram TransactionPartnerUser](https://core.telegram.org/bots/api#transactionpartneruser). No real Telegram calls/payments are used by tests; local bot credentials remain disabled.
- Migration **050_atomic_season_finalization.sql** finalizes ranks, tiers and season flags in one database function. Concurrent/repeated closure keeps the first final ranks. Missing season and invalid tier configuration fail without partial writes. Tied scores use id for deterministic ordering. This does not introduce currency payouts or a new reward service.

A database and an external match runtime cannot share a transaction. A process crash immediately after runtime creation can still leave an empty runtime until existing idle-match cleanup; the lease expires so acceptance can retry. No active/joined runtime is terminated by the new cleanup signal.

## Verification

- Four regressions reproduced before the fix: busy challenge leaked BEGIN; competing accept created a runtime; failed Stars payment returned success; missing payer/invoice identity was accepted. Evidence: `logs/pool-safety-before.log`.
- Server suite: 276 passed, 16 skipped (opt-in SQL/infrastructure cases). Nine targeted runtime/verification regressions included.
- Opt-in PostgreSQL suite: five passed, using four pooled connections and a disposable schema. It exercises actual production SQL, concurrent confirmations/finalizations, failed notification writes, failed tier parsing, payment replay, rollback followed by retry, and challenge status/read-state atomicity. The owned schema is removed in finally. No application users or payments are modified by these SQL tests.
- Commands: `npm --prefix server run build`; `node --test server/tests/**/*.test.js`; `RELIABILITY_SQL_TESTS=1 node --test server/tests/reliability/atomic-writes-sql.test.js`.
- Local database backup: ignored `logs/backups/local-before-reliability-20260908.dump`. Only migration 050 was applied to the local application database; migration 049 already existed. Local Nakama restarted to load the fixes.
- Full local practice completed all 30 configured Tenses questions, 56-second question timer, 3016ms preparation, results and review. No category configuration was changed.
- Two normal local accounts completed all 30 ranked rounds; a reload during question 2 rejoined the same runtime. **The final combined history/rematch assertion failed**: `ranked.every(s => s.history === rounds && s.result.rematchAvailable)`. This is unresolved. The script did not save the two individual values before asserting, so do not assume which condition failed. In-session history after reload is a possible cause, not a diagnosis.
- Because that assertion stopped the script, this run did NOT verify rematch/surrender or collect/assert the reveal interval array. Tournament gameplay was NOT rerun today. Do not report those as passing.
- Evidence/harness: `logs/reliability-game-live-20260908.log` and `.cjs`. Its finally block returned players out of game and closed the browser. The process finished before the stop request was handled. No test process remains running.

## September 8 resumed verification — completed locally

The ranked final assertion was diagnosed: reloaded player history had 29 questions, opponent history 30, while both had `rematchAvailable: true`. Rejoining sent only the current question/reveal and never reconstructed earlier review items.

- Server now tracks explicitly revealed rounds and sends opcode 22, private to the reconnecting participant, in batches of ten. It restores original question/options/passage/explanation and each player's recorded answers. Unrevealed/current/future answers are excluded, including on surrender. Spectators do not receive personal review.
- Client merges completed rounds by question number, checks account and match identity, and does not replay phase/sound/score effects. Four client and three server recovery regressions pass.
- Latest full suites: **279 server passed, 16 skipped; 23 client passed**. Server/client builds passed. Local runtime reloaded; the final challenger-ended guard is included.
- Real local ranked: 30 questions, reload in question 2, both full reviews of 30 items visible, equal final score maps, rematch into a new shared runtime, surrender and opponent result all passed. The 30 measured reveal intervals were **994–1049ms**. No browser exceptions. Evidence: `logs/ranked-review-recovery-live.log`, `logs/ranked-review-recovery-results.json`, `logs/game-experience-live-report.json`.
- Real human tournament BO3: three separate runtime games, reload/rejoin in game 2, 2–1 series, correct champion/runner-up, correct Back to tournament destination. The owned QA event was deleted in finally. Evidence: `logs/tournament-series-reliability-20260908.log`.
- Practice completed 30 questions before the pause, as recorded above. The follow-up did not repeat it unnecessarily.

This closes the **local** gameplay verification gap. Production gameplay has not been reverified or changed. Durable history across completed match sessions is separate from this active-runtime reconnect fix.

Activity and account entry subsequently completed locally; see CONTINUE-HERE.md for the latest next work. Preserve the original design direction and continue locally without agents.

## Deployment status

**Local only; not deployed.** Future release needs migration 050 before the matching runtime. Keep standalone deployment isolation, fresh backup and the tournament migration 049. Do not run the legacy blanket migration/deploy scripts or overwrite either live database from the local copy.
