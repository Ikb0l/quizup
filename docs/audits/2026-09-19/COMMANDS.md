**Audit evidence — functional behavior only**

Target: `e561dcb` (application source `be7489a`), Node 24.16.0. The main report is [PRODUCTION-LOGIC-AUDIT-2026-09-19.md](../../PRODUCTION-LOGIC-AUDIT-2026-09-19.md).

These scripts assert the defects as they existed during the audit. A successful reproduction is evidence of a bug, not evidence that the workflow is correct. Turn them into normal regression tests with corrected expectations when implementing fixes.

From the repository root, with installed dependencies and a current server build:

```bash
npm run check
npm run test:server
npm run build:client
npm run build:admin
node --test client/tests/*.test.cjs
npm --prefix admin test
node docs/audits/2026-09-19/backend-repros.cjs
node docs/audits/2026-09-19/frontend-repros.cjs
node docs/audits/2026-09-19/home-publish-repro.cjs
```

The backend script has 12 reproductions: 11 functional defects and the separately qualified UTF-8 byte-array branch. The frontend script has five functional reproductions; the Home script supplies the sixth frontend reproduction. Additional SQL/notification/Stars reproductions supply four, for 21 confirmed workflow failure reproductions in total. All use synthetic identities; the scripts contain no live provider credentials.

The additional reproduction and SQL suites were run against an entirely new local PostgreSQL 16 cluster, bound to loopback, database `quizup_audit`, user `audit_user`, port `5443`. The cluster was stopped after the audit. They must only be rerun against an explicitly disposable database; the existing application's beta database can use the same port and must not be substituted. The adapter is opt-in and rejects unexpected Docker commands. It only replaces old Docker connection discovery and psql invocation with the isolated database; it does not change SQL or assertions.

After creating that disposable database, enabling `pgcrypto`, and creating its test marker:

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE local_beta_rehearsal_guard (stack_id text PRIMARY KEY);
INSERT INTO local_beta_rehearsal_guard VALUES ('beneficial-knowledge-beta-2026-09-13');
```

The executed integration commands were:

```bash
QUIZUP_DISPOSABLE_AUDIT_DATABASE=1 RELIABILITY_SQL_TESTS=1 TOURNAMENT_SQL_TESTS=1   node --require ./docs/audits/2026-09-19/isolated-postgres-adapter.cjs --test   server/tests/reliability/*sql.test.js server/tests/tournament/*sql.test.js

PROGRESSION_TEST_DATABASE_URL=postgresql://audit_user@127.0.0.1:5443/quizup_audit   node --test server/tests/progression/accounting-postgres.test.js

QUIZUP_DISPOSABLE_AUDIT_DATABASE=1   node --require ./docs/audits/2026-09-19/isolated-postgres-adapter.cjs   docs/audits/2026-09-19/additional-repros.cjs
```

The migration-replay reproduction only changes its own random temporary schema, then drops that schema. The progression suite also creates/drops its own schema. The adapter is audit evidence, not an application connection utility.

Browser fixtures ran with an isolated, no-proxy Vite service at `127.0.0.1:5299`, started from `client/` so Tailwind found its configuration. Environment variables were `CLIENT_TEST_URL=http://127.0.0.1:5299`, `PLAYWRIGHT_MODULE=/tmp/ielts-playwright/node_modules/playwright/test`, and `CHROMIUM_PATH=/home/ikbol/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`. Those tooling paths were available in this session and are not portable prerequisites. Test concurrency was 1; network/backend behavior was fixture-controlled.

The 65-test browser group: `mobile-startup`, `mobile-layout`, `match-sequence`, `dialog`, `chat`, `chat-inbox`, `chat-gestures`, `progression`, `profile-hero`, `profile-awards`, `public-profile-awards` (`client/tests/*.browser.cjs`). The additional 15-test group: `live-arena`, `chat-presentation`, `product-motion`, `match-audio`. Both passed. Real Telegram/mobile hardware and a live Nakama backend were not used.

Machine-readable backend and additional results are retained here. Full logs from this local session remain under `/tmp/quizup-audit-20260919`; that temporary location is not a permanent archive. The report contains all conclusions needed without those logs.

The subsequent [external-audit reconciliation](../../AUDIT-RECONCILIATION-2026-09-19.md) adds eight isolated runtime probes and a read-only inspection of bundled seed files. It uses the existing server build, synthetic adapters and no live database/provider:

```bash
node docs/audits/2026-09-19/external-audit-repros.cjs
```

`external-audit-results.json` records that run. These assertions reproduce existing defects rather than assert the intended fixed behavior. The seed check evaluates the importer's category-selection rule without executing the importer or changing content.
