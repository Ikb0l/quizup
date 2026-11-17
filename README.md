# QuizUp — Beneficial Knowledge

Standalone QuizUp: real-time quiz battles, tournaments, player profiles and direct
chat, with a separate administration dashboard. The player app supports English
and Uzbek and runs in a browser or as a Telegram Mini App.

## Project layout

| Directory | Purpose |
| --- | --- |
| `client/` | React player app, Vite, Zustand, translations and browser checks |
| `admin/` | React administration dashboard, TanStack Query and moderation tools |
| `server/` | Nakama TypeScript runtime, PostgreSQL migrations and server tests |
| `docker/` | Local and production service definitions and maintenance scripts |
| `scripts/` | Local setup, asset preparation and deployment utilities |
| `docs/` | Feature records, asset licenses, verification and deployment notes |

## Install, build and test

Use **Node.js 26.13.1** and npm. Dependencies are locked separately for the root,
server, client and admin packages.

```bash
git clone https://github.com/Ikb0l/beneficial-knowledge.git
cd beneficial-knowledge
npm ci
npm --prefix server ci
npm --prefix client ci
npm --prefix admin ci

npm run check
npm run build
npm run build:admin
npm run test:server
node --test client/tests/*.test.cjs
npm --prefix admin test
```

These checks run without production credentials or a live database. The server
suite skips its opt-in PostgreSQL integration checks unless their environment
flags are set. Browser scripts under `client/tests/*.browser.cjs` require their
local fixtures and running services; they are separate from the checks above.
GitHub Actions runs the builds, lint and automated suites on pushes to the main
branches and on pull requests.

## Run locally

For the recovered installation, use `LOCAL-UPGRADES.txt` in the
`vpsgetingdata` workspace. It starts the verified local previews with the
recovered learning content and media. The legacy WSL launcher below requires
files from the original development machine and is not a fresh-install path.

The existing Ubuntu/WSL workspace uses Docker Compose, PostgreSQL 15, Redis and
Nakama 3.42.0. Follow [LOCAL_WSL.md](LOCAL_WSL.md) for its configuration and local
development accounts.

```bash
npm run local:up
npm run local:status
npm run local:down
```

The player app opens at `http://localhost:5200`, the admin dashboard at
`http://localhost:3001`, and the Nakama console at `http://localhost:7351`.

**The WSL launcher expects an existing local database or the private database
backup described in LOCAL_WSL.md. A fresh Git clone does not include that backup,
player data or configured accounts.** The build and test commands above work
independently of it. A local WSL environment file must be supplied separately;
real environment files stay outside version control.

## Current functionality

- Ranked and practice quizzes, question review and match history.
- Tournaments, brackets, readiness, reconnect handling and admin diagnostics.
- Profiles, friends, player follows, topic discovery and rankings.
- Direct chat with replies, edits, personal organization, reactions and stickers.
- Activity inbox and question, player and message reports with admin review.
- Administration for questions, users, categories, tournaments and game settings.
- Seasons, permanent cosmetic rewards and championship finals, with publication controlled in Admin.

XP/progression and community features are included in the deployed application.
AI question generation remains disabled in production; its maintenance worker
honors the existing feature flag and kill switch. Provider-backed generation was
not exercised during the latest deployment.

## Production and deployment

The standalone player app is at [app.quizupuz.chat](https://app.quizupuz.chat),
with administration at [admin.quizupuz.chat](https://admin.quizupuz.chat).

[The October 10 deployment record](docs/VPS-DEPLOYMENT-2026-10-10.md) documents
the active release, verification and rollback. Treat the
older deployment helpers as operator tools that require review for the target
environment; the restored database must not have all historical migrations or
seed scripts replayed indiscriminately. Migration 051 uses `CREATE INDEX
CONCURRENTLY` and must run outside a transaction.

Repository updates and CI checks do not deploy to the VPS. Releases require
target-specific environment configuration, database backup and migration checks,
and verification of actual frontend pages and assets. This project is the
standalone application; other applications on the shared host are separate.

## Documentation and assets

- [Current development and operations handoff](docs/CONTINUE-HERE.md)
- [Reports and moderation](docs/REPORTS-2026-09-08.md)
- [Direct chat delivery](docs/COMPLETE-CHAT-DELIVERY-2026-09-08.md)
- [Player names](docs/PLAYER-NAMES-2026-09-09.md)
- [UI font assets](docs/UI-FONT-ASSETS.md)
- [Chat expression assets and licenses](docs/CHAT-EXPRESSION-ASSETS.md)

Environment files, credentials, database archives, dependencies, build outputs
and local verification logs are excluded from Git. Asset license notices are
included alongside the distributed fonts and artwork.
