# Running in Ubuntu / WSL

## Current local session — October 26

The local preview is running with the latest competition fixes and migrations
through 189, preserving the existing `quizup_review_20261024` database and review
accounts listed below. Player and Admin now run directly from this workspace
using Vite; Nakama loads the current built server bundle. URLs remain
http://localhost:5200 and http://localhost:3001, with the API on port 7350.

Current process IDs and verification are in
`logs/competition-repairs-20261026/local-pids.json` and
`logs/competition-repairs-20261026/local-start-verification.json`.
The native PostgreSQL cluster still uses port 18643 and the data directory below.
A private database backup was retained before applying the local migrations.
External Telegram and AI delivery remain disabled. Production was not changed.

## Previous feature review — October 24

The reviewed release was deployed with the owner’s approval as
`bk-20261024-review`. The running local preview still serves optimized
local builds and a native Nakama 3.21.1 backend against the isolated
`quizup_review_20261024` PostgreSQL database. Docker was unavailable without
privileged service access, so the existing Docker volumes were preserved.

- Player: http://localhost:5200 — `review_player` / `ReviewQuiz123!`
- Second player: `review_guest` / `ReviewQuiz123!`
- Admin: http://localhost:3001 — choose **Admin Token**, ID `999000001`, token `local-quiz-admin`.

These are local-only review credentials. Both frontend URLs have been checked
from Windows. The local database contains a copy of the existing question library
plus clearly named local review examples; edits here do not affect production.
External Telegram delivery and AI integrations are disabled. Local tournament,
progression, season and fair-play maintenance remain running.

The sample announcement is targeted to `review_player`; the other account proves
audience isolation. Its automatic popup has already been exercised; use **Read
announcement** to reopen it. The sample selected-player tournament leaves
`review_player` invited and `review_guest` checked in for comparison.

Announcement controls: **Withdraw** removes a notice from players’ Home and
Activity while retaining Admin history. An expiry removes it from Home and
disables actions, while the ended notice remains in Activity. Closing a popup
keeps the Home notice; **Dismiss** hides it for that player. A popup opens at most
once per player per announcement, with at most one automatic popup per player
per app session. Editing or republishing does not reset that limit. Custom repeat
counts and daily/weekly reminders are not implemented. Visible online views
recheck every 30 seconds and on focus/reconnect; offline copies cannot refresh
until connection returns.

The compact responsive UI follow-up is active in the same local preview.
Screenshots for phones, tablets, desktops and landscape, plus the announcement
wave recording, are in `logs/ui-responsive-20261024/`. Open **Read announcement**
to see it; choose **Read more** for the complete message.

The release review also shortens invitation buttons to **Accept / Decline** and
checks saved games against the server before offering recovery. Missing or
finished games no longer reappear after sign-in; interrupted active games and
pending results retain their appropriate recovery paths. Latest verification
receipts are in `logs/release-review-20261024/`. Production deployment and public
browser receipts are in `logs/deploy-20261024-review/`.

Processes, screenshots and verification receipts are in
`logs/competition-announcements-20261024/`, including `local-pids.json` and
`local-review.json`. The frozen preview source is `/tmp/bk-features-20261024`;
workspace edits require rebuilding/resyncing this optimized preview. Native
PostgreSQL currently uses port 18643 and data directory
`/tmp/bk-ci-pg-20261024-pdlz__6b`. Do not start the Docker launcher on the same API
and frontend ports while this native preview is running. The original Docker
workflow below remains available; no existing local database was reset.

## Saved Docker setup (not the active preview)

The Docker-based local database lives in a separate Docker volume. Its content depends on
the backup used when that volume was first created and subsequent local edits.

## Open the apps

These URLs are reachable from a Windows browser:

| App | URL | Local login |
| --- | --- | --- |
| Player | http://localhost:5200 | Nickname `wsl_player`, password `LocalQuiz123!` |
| Admin dashboard | http://localhost:3001 | Choose Admin Token; Telegram ID `999000001`, token `local-quiz-admin` |
| Nakama console | http://localhost:7351 | Username `admin`, password `dev_console_password_change_me` |

The player account and referral code `LOCALWSL` were created in this local
database during setup. Use the referral code to register another browser user.
The admin credentials come from `.env.wsl`. These credentials are for local use.

## Start, stop, and inspect

In Ubuntu:

```bash
cd /mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowlede/beneficial-knowledge
npm run local:up
npm run local:status
```

`local:up` starts Docker if needed, installs missing app dependencies, builds the
server, starts PostgreSQL and Redis, and restores the backup only if the local
database is empty. It loads the server bundle into Nakama and starts both Vite
apps in the background. Run it again after restarting WSL or editing server code.
React changes reload automatically while the apps are running.
For an empty local database, the default backup path is
`../database/beneficial-knowledge-postgres-prod/nakama.dump`. If your backup is
elsewhere, set `BK_LOCAL_DB_BACKUP=/absolute/path/to/nakama.dump` for `local:up`.

```bash
npm run local:down
```

Stopping removes this setup's containers and stops its Vite processes. The local
PostgreSQL and Redis volumes are retained, so local data survives the next start.
Other projects' containers are managed separately.

This WSL instance does not use systemd. If Docker needs to be started manually:

```bash
sudo service docker start
```

Logs are in `logs/client.log` and `logs/admin.log`. Backend logs:

```bash
docker compose --env-file .env.wsl -f docker/docker-compose.wsl.yml logs --tail 100
```

## Local configuration and data

`docker/docker-compose.wsl.yml` reuses the development service definitions under
the Compose project `beneficial-knowledge-wsl`. It uses separate container names,
a separate network, and volumes `beneficial-knowledge-wsl_postgres_data` and
`beneficial-knowledge-wsl_redis_data`. PostgreSQL is at `127.0.0.1:5433`; Redis is
available inside the Docker network. App and API ports bind to localhost.

`.env.wsl` is copied from `.env.wsl.example` when missing. The two
`.env.development.local` files configure Vite to proxy HTTP and WebSocket requests
to the local Nakama API on port 7350. Original environment files are preserved.

Each local start clears the restored Telegram bot setting, disables community
alerts, disables AI generation, and deactivates AI provider credentials in the
local database. Telegram login requires a separately configured bot and is not
part of this browser setup. The original database archive is preserved.

The backup already has its application schema. The WSL launcher does not replay
all historical app migrations. Do not run the old `db:seed` script on the
restored database: its category list is empty and it deletes existing questions.

## Project map

`client/` is a React 18 and Vite player app using Zustand for state, i18next for
English/Uzbek translations, and the Nakama JavaScript client for HTTP RPCs and
real-time WebSocket matches. It supports browser accounts, Telegram accounts,
ranked and practice quizzes, tournaments, leaderboards, friends, and profiles.

`admin/` is a separate React and Vite dashboard with TanStack Query and role-based
permissions. It manages questions, categories, users, tournaments, settings,
referral codes, background jobs, and AI question generation.

`server/src/main.ts` registers the Nakama runtime hooks, RPCs, and quiz match
handlers. `server/src/main/` contains authentication, configuration, matchmaking,
and administration; `server/src/features/` contains tournaments, seasons, and
other game features. TypeScript and esbuild produce `server/build/index.js`.
PostgreSQL stores Nakama accounts and the custom application tables. The cron
container invokes local maintenance RPCs for tournaments and notifications.

## Verification and login fix

The browser setup exposed reversed arguments in the existing password verifier.
`web-auth.ts` and the local Nakama declaration now use hash first, plaintext
second, as specified by the [Nakama runtime API](https://heroiclabs.com/docs/nakama/server-framework/typescript-runtime/function-reference/#bcryptcompare).

```bash
npm run test:local
```

This checks registration, subsequent password login, rejection of an incorrect
password, admin authentication, and access to the restored quiz categories
against the running WSL backend. It creates one local test player and a referral
code per run. It reproduced the login failure before the fix.

Verified during setup: all three builds, all 100 existing server tests, the live
authentication smoke check, player and admin browser login, and a practice quiz
receiving a question over WebSocket. Windows HTTP checks returned 200 for both
apps. A complete `local:down` / `local:up` cycle preserved the question library
and the local player account.
