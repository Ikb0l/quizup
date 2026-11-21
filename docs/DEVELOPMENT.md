# Develop QuizUP

Use Node.js **26.13.1** for the JavaScript workspaces (see `.nvmrc`). Use the
checked-in lockfiles and `npm ci`. Runtime databases and optional
provider services must be configured separately from compilation.

## Build and test entry points

```bash
npm ci
npm --prefix server ci
npm --prefix client ci
npm --prefix admin ci
npm run check
npm run build
npm run build:admin
npm run test:server
```

Database-backed tests must use a separate disposable test database. Browser tests
may require their documented fixture server and Playwright/browser installation.
Skipped integration tests are not evidence that an external provider works.

## Source map

| Path | Purpose |
| --- | --- |
| `client/` | Player web application; English and Uzbek interfaces. |
| `admin/` | Administrator web application. |
| `server/` | Nakama TypeScript runtime, recorded SQL migrations and tests. |
| `docker/` | Service and maintenance-worker definitions. |
| `lib/` | Shared UI and utility code. |

## Existing installations and migrations

The packaged release is a reproducible starting point. Develop in this checkout,
not by editing files inside an installed the shared immutable cache kit. Preserve migration
files that have already been released; add a new forward migration. Quiz runtimes
check migration receipts at startup, so apply the corresponding application
migrations before switching to a new runtime. Never replay the entire historical
migration set over a populated database.

- The current UI retains some QuizUp / Beneficial Knowledge labels; QuizUP is the distribution name.
- Provider-backed AI generation and Telegram features require your own configuration.
- Server tests with external database flags are opt-in; a passing unit run does not imply those integrations ran.

## Installer verification

The Python installer checks can run without Docker or production credentials:

```bash
python3 -m unittest discover -s tests -p test_install.py
```

They cover reuse from a directory and an archive, changed-file verification,
corrupt baseline/update rejection, path traversal rejection and repeat preparation.
