# Progression administration

The admin console's **Progression** area reads real progression tables and calls the same atomic accounting functions as the runtime. Regular admins have `progression.view`; `progression.configure`, `progression.correct` and `progression.reconcile` are restricted to super admins. Every RPC checks the capability and performs a fail-closed live ban check. Browser state does not authorize a mutation.

## Operator workflows

- **Overview:** current epoch, control revision, active rules/catalogue, rollout flags, enrolled accounts, net XP, mode totals, pending/review counts, queue age, corrections, outbox and latest 20 published releases/drafts.
- **Rules:** copy the current catalogue or an existing draft; edit supported XP rates and English/Uzbek copy; retire cosmetics while retaining existing ownership; save with optimistic draft revision checking; preview and publish immutable versions. The deployed evaluator fixes predicates, stable reward identities, curated asset paths and existing level thresholds. New definitions require an explicit catalogue/code migration.
- **Rollout:** preview controls separately from catalogue publication. A scheduled catalogue applies to matches created after activation; source facts retain their captured rules. Rollout switches act immediately. Keep capture, application, UI and notification switches explicit when preparing a release.
- **Players:** search existing accounts, inspect overall/topic progress, counters, owned/equipped rewards, achievements and paginated receipts. Exceptional positive grants are capped at 10,000 overall XP with optional explicit topic allocation; they never fabricate correct-answer or win evidence.
- **Corrections:** choose a receipt and record a private support reason. The server calculates the effect, binds it to a preview hash and account revision, and checks them again under the account lock. The existing destructive-action dialog confirms the displayed impact. Transport retries reuse the original request ID. Editing any field discards the old preview, including a late response to an earlier request.
- **Recovery:** inspect pending/review/applied/ineligible sources, attempt counts, safe errors and the blocking predecessor. Retry is disabled for a source blocked by an earlier event. Terminal resolution uses the correction preview to invalidate a pending or reviewed source without inventing an award.
- **Diagnostics:** compare up to 100 account balances with ledger sums per database statement, then continue through keyset pages; inspect missing receipts, unsupported versions and the runner heartbeat. A bounded reconciliation invocation processes up to 25 queued sources. It does not blindly repair a mismatched balance.

All administrative mutations write the existing audit log. Draft mutations and reconciliation run claims are implemented in migration 063; catalogue publication, source retry and correction use migration 062. Reconciliation claims use expiring leases so a concurrent duplicate does not start another run; retries after a worker interruption remain safe because each source application is idempotent. Personal progression query data is removed on administrator session changes.

The console follows the existing English administration UI. Player-facing catalogue copy has explicit English and Uzbek editors. Public profile privacy is enforced by player RPCs, separately from authorized staff inspection.

## Verification

- `cd admin && npm run build && npm run lint && npm test`
- `cd server && npm run build && node --test tests/admin/progression-admin.test.js`
- Real admin SDK smoke: `node server/scripts/progression-admin-smoke.cjs --run` reads the dedicated ignored beta environment file, exercises read/draft/preview RPCs with UTF-8 copy and cleans up its own draft/audit/request rows. It never publishes rollout flags.
- Opt-in PostgreSQL regression: set `PROGRESSION_TEST_DATABASE_URL` for the dedicated loopback database on port 5443, then run `node --test tests/progression/admin-sql.test.js`. The test refuses other hosts/ports and rolls back every fixture.

Regression cases cover capability denial, fail-closed ban lookup, immutable catalogue requirements/assets, unsafe XP values, view-only controls, stale previews, correction retry idempotency, blocked queue sources, private cache cleanup, draft revision conflicts, audit rows and durable reconciliation claims. Runtime/PostgreSQL accounting verification is maintained separately from the admin boundary tests.
