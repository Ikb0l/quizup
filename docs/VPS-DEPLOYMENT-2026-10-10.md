# QuizUp season and tournament operations deployment — 10 October 2026

Release `bk-20261010-season-operations` is live at [app.quizupuz.chat](https://app.quizupuz.chat) and [Admin → Seasons](https://admin.quizupuz.chat/seasons). Nakama 3.21.1 reports runtime `1.0.0+b709956c3a6c0f05`.

The release adds the simplified season Setup → Review → Schedule workflow, automatic reward-theme rotation, optional monthly recurrence, tournament operations and calendars, online-final integration, and setup recovery for missing content, invalid calendars and expired start times. The season and tournament workers are healthy. The tournament worker now also exposes its maintenance health through Docker.

**Season publication, admissions, accounting, grants, inbox delivery and player visibility retain their disabled settings.** No live season was published and no local draft or synthetic account was transferred into production. Enable the required service controls and review the intended competition in Admin when ready. Ordinary gameplay admissions are open. Existing AI and other application settings were preserved.

## Verification and preservation

- Applied **28 migrations, 138–165**. All **164 migration files** pass checksum verification; repeating the production migration runner applied zero migrations.
- Restored the preflight production backup into an isolated database, rehearsed the migrations and ran the actual release runtime there. All **90 enabled SQL regression cases** passed, covering private question content, online finals, tournament operations and concurrency.
- The production-copy browser rehearsal scheduled both **32-player single elimination and 128-player double elimination** finals through Setup → Review → Schedule. It checked reload/mobile behavior, stale four-hour calendars, missing-bank repair, validation messages and the expired-start recovery while preserving the chosen end date, bank and final configuration. Synthetic events were cancelled afterward.
- Two synthetic players completed an actual Autotest game against the copied production bank: **15 questions each, 22 required-image downloads and two accepted results**, in 95.0 seconds. Maximum measured RPC durations were 772 ms for topics, 284 ms for matchmaking, 195 ms for an image and 59 ms for results. An initial run overlapped with test topic creation and timed out; the successful run used a stable fixture catalogue and a runner that renews searches like the app. No matchmaking application change was made during deployment.
- The workspace suites passed **758 server tests** (89 opt-in skips), **370 client tests** and **265 Admin tests**. All three production builds and the project type/lint checks passed. Application source and assets matched the frozen release after deployment. The separately enabled SQL cases above supplement the default server run.
- Public browser checks passed for login/registration, deep links, existing-account session restoration, Home/topics/tournaments/profile/season navigation, real WebSocket traffic, Admin controls and the unsaved online-final setup form. Viewports covered 320, 390, 1280 and 1440 pixels as applicable. All **26 sound effects** loaded and decoded; no uncaught browser errors or failed application responses occurred in the public checks.
- All **545 public frontend files**, the loaded runtime bundle and frontend proxy configurations matched their release hashes. Previous **852 player and 625 Admin hashed assets** remain available to already-open clients. Entry HTML is not cached.
- Preserved **487 users, 56,466 questions, 43,120 active questions and one tournament**. Fingerprints over the original columns of twelve critical tables matched before and after migration/switch, including users, questions/images/categories, wallet and progression ledgers, tournaments/participants/matches, seasons and championships.
- All **34 unaffected containers** retained their IDs and start times. Shared proxy configuration, base Compose configuration, environment files, PostgreSQL and Redis were preserved.
- Public API readiness passed through all three domains with the expected runtime and schema. The post-switch observation found no pending accepted results/progression, ongoing saved attempts, ready/in-progress fixtures or unbalanced XP. Sixteen historical ownership references had no recent activity and were left intact. Runtime error/fatal entries were absent during public verification.

The controlled switch lasted **181.14 seconds**, beginning at **04:20:51 Asia/Tashkent on October 10** (23:20:51 UTC on October 9). It drained ordinary admissions, gated only QuizUp's localhost proxy ports, stopped its workers, took a final backup, migrated and verified replacement services before reopening traffic. All eight application services were running afterward; every configured health check was healthy. Before rehearsal cleanup, the host had about 4.35 GiB disk space free and 1,003 MiB available memory. These are observations, not a concurrency or capacity guarantee.

## Release and recovery

- Release: `/home/quizup/releases/bk-20261010-season-operations`.
- Backup: `/home/quizup/deploy-backups/bk-20261010-season-operations`.
- Restricted local backup copies: `/home/ikbol/deploy-private/bk-20261010-season-operations`.
- Evidence: `logs/deploy-20261010-season-operations/` and the remote release directory.
- Final backup: `database-at-switch.dump`, **136,366,115 bytes**, SHA256 `30af7c24968a0a46763639fa437e4a10b129c4fdb5c78991ac44f1a525614a2b`. Its local copy matches and passes `pg_restore --list`.
- Preflight backup: **136,366,117 bytes**, SHA256 `5c4c62ca1fd1a3be7bcb00359277aeadf703d942a09f3ec37a9515ab9b7e887d`. This archive was actually restored for the rehearsal; its local copy also matches.

Use the existing Compose project, both private environment files and this release overlay:

```bash
docker compose -p docker \
  --env-file /opt/quizup/beneficial-knowledge/.env.production.ready \
  --env-file /home/quizup/releases/bk-20260923-01/.env.runtime \
  -f /opt/quizup/beneficial-knowledge/docker/docker-compose.prod.yml \
  -f /home/quizup/releases/bk-20261010-season-operations/compose.release.yml \
  ps
```

The release includes `compose.frontend-rollback.yml`. Substituting that overlay and targeting only `client admin` with `up -d --no-deps --no-build --pull never` restores the preceding frontend images while retaining the compatible runtime, workers and schema. Prefer a forward backend fix after new writes. Restoring a database is a separate recovery operation requiring reconciliation of later writes; the switch-time dump contains the temporary closed ordinary-admission flag.

The three candidate containers, isolated database, maintenance rules and temporary local SSH tunnel were removed after verification. Release images, manifests and backups remain. Documentation was updated after the frozen application snapshot. Physical Telegram iOS/Android acceptance and production-scale load were not tested. This release does not publish the first competition.

The subsequent GitHub source checkpoint on the private repository's `production` branch includes the deployed application, its tests and these deployment records. GitHub CI verifies that checkpoint independently; pushing source does not deploy to the VPS. Credentials, database archives and local verification output remain outside Git.

The GitHub follow-up installs locked player dependencies when checking Admin's shared components. It also updates the older runtime integration fixture to use fresh private tournament content and checks indexed duplicate lookups without requiring one specific index name. Runtime source and migration bytes remain identical to the deployed release.
