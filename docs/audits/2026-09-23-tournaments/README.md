# Tournament audit evidence

Main report: [17 findings and implementation order](../../tournament-audit-2026-09-23.md).

The findings have since been implemented; see the [fix and verification report](../../tournament-fix-progress-2026-09-23.md) and `fix-verification/`. The original runners and captured results below preserve pre-fix evidence. Assertions that expect a defect are expected to fail against the corrected code; do not use them as current acceptance tests.

**These are known-defect demonstrations. A PASS means the defect was observed, not that the application is correct.** They are deliberately kept outside the normal regression suite. When fixing a finding, add appropriate intended-behavior regression coverage to the owning application suite.

| Artifact | Purpose |
| --- | --- |
| `repros.cjs` | 13 demonstrations using the actual compiled server functions and transpiled client store/view models with mocked Nakama I/O |
| `sql-repros.cjs` | Actual SQL/stored functions against a disposable schema-only copy: partial deletion, duplicate seeds, DQ overwrite, DQ placement; one withdrawal safety control |
| `admin-draft-repro.test.tsx` | Rendered React/jsdom demonstration of discarded draft resurrection |
| `run-admin-repro.cjs` | Temporarily copies that fixture next to the admin component, runs Vitest, and removes its own copy in `finally`; refuses to overwrite an existing file |
| `runtime-results.txt`, `sql-results.txt`, `admin-results.txt` | Captured demonstration results |
| `atomic-start-results.txt` | Existing opt-in atomic-start test results on disposable PostgreSQL |
| `verification.txt` | Existing-suite and build result summaries |
| `source-sha256.txt` | Fingerprints of the principal reviewed files, since this checkout has no Git metadata |

Run from the repository root, using the already-installed repository dependencies:

```bash
npm --prefix server run build
node --test docs/audits/2026-09-23-tournaments/repros.cjs
node docs/audits/2026-09-23-tournaments/run-admin-repro.cjs
```

The SQL fixture intentionally performs destructive operations on its synthetic events. **Use only a disposable database, never the application's database URL.** It requires an explicit opt-in and leaves its synthetic rows in that disposable database for inspection. No account messages or Telegram notifications are sent by these fixtures.

The audit used a schema-only dump from the existing local Docker database and PostgreSQL 16 binaries installed in WSL. This reproduces that setup with no application rows copied:

```bash
umask 077
audit_pg_dir=$(mktemp -d /tmp/bk-tournament-audit-pg.XXXXXX)
audit_schema=$(mktemp /tmp/bk-tournament-audit-schema.XXXXXX.sql)
audit_pg_bin=/usr/lib/postgresql/16/bin
audit_port=55937

docker exec beneficial-knowledge-wsl-postgres \
  pg_dump -U postgres -d nakama --schema-only --no-owner --no-privileges > "$audit_schema"
"$audit_pg_bin/initdb" -D "$audit_pg_dir" -A trust --no-locale
"$audit_pg_bin/pg_ctl" -D "$audit_pg_dir" -l "$audit_pg_dir/server.log" \
  -o "-h 127.0.0.1 -p $audit_port -k /tmp" start
"$audit_pg_bin/createdb" -h 127.0.0.1 -p "$audit_port" bkaudit
"$audit_pg_bin/psql" -h 127.0.0.1 -p "$audit_port" -d bkaudit \
  -v ON_ERROR_STOP=1 -f "$audit_schema"

audit_database_url="postgresql://$(id -un)@127.0.0.1:$audit_port/bkaudit"
TOURNAMENT_AUDIT_DISPOSABLE=1 TOURNAMENT_AUDIT_DATABASE_URL="$audit_database_url" \
  node --test docs/audits/2026-09-23-tournaments/sql-repros.cjs

TOURNAMENT_TEST_DATABASE_URL="$audit_database_url" \
  node --test server/tests/tournament/*.test.js
TOURNAMENT_SQL_TESTS=1 ADMIN_WORKSPACE_DATABASE_URL="$audit_database_url" \
  node --test server/tests/tournament/tournament-atomic-start-sql.test.js

"$audit_pg_bin/pg_ctl" -D "$audit_pg_dir" -m fast stop
rm -rf -- "$audit_pg_dir"
rm -f -- "$audit_schema"
```

Use an unused port if 55937 is occupied. The separate atomic-start command is intentional: some other opt-in tests still invoke Docker directly rather than honoring the supplied database URL. They were left skipped rather than redirected into application data. The SQL reliability tests create and remove their own schema inside the disposable database.

The report distinguishes synthetic reproduced conditions from the local read-only observations. In particular, the local database contained zero linked tournament history rows and zero events with coin/badge reward fields at audit time. Neither conditional finding is presented as an existing local incident.
