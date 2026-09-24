# Standalone QuizUp deployment — September 23, 2026

The current workspace is deployed at [app.quizupuz.chat](https://app.quizupuz.chat),
[admin.quizupuz.chat](https://admin.quizupuz.chat), and
[api.quizupuz.chat](https://api.quizupuz.chat). It replaces the September 20 release.

## Release and isolation

- Release directory: `/home/quizup/releases/bk-20260923-01`.
- Images: `bk-client:20260923-01` and `bk-admin:20260923-01`.
- Nakama engine: **3.21.1**, matching the tested local engine.
- Application runtime: **`1.0.0+da1ea5ce83c6c9cd`**.
- Regular runtime SHA256: `3a1d488368aafe884c61c2399020afa48da6704f678d14cc9dbd49f4d480571d`.
- Verified snapshot: **1,333 source files and 246 artifacts**, including 245 frontend files and the regular Nakama bundle. Source includes untracked workspace changes; this checkout has no `.git` directory.

The release includes the five-tick match loop, trusted answer receipt timing,
delayed-question deadline correction, tournament lifecycle and result fixes,
progression recovery changes, and the player/admin application. The event queue
setting is 32,768. The production runtime uses the regular bundle; the experimental
lean bundle and native Windows load-test settings are not production configuration.

Only the standalone backend, player, admin, and maintenance services changed.
Notification duties previously embedded in tournament maintenance now run in their
own worker. The AI worker honors the existing disabled flag and active kill switch;
AI jobs and provider attempts remained zero. All four maintenance workers are running;
progression also passes its heartbeat health check.

All **34 unaffected existing containers** retained their IDs and start times,
including standalone PostgreSQL/Redis and every other application's containers.
Nine HTTP route checks retained their previous status/redirect behavior, including
the school routes. The existing shared Caddyfile, base Compose file, production
environment file, previous release overlay, and original Nakama configuration
file are unchanged. No Docker-wide shutdown, pruning, or source-directory replacement
was performed. Builds and rehearsal ran locally.

## Database and backups

All nine migrations **093–101** passed on two isolated restores of a fresh production
PostgreSQL 15 dump before application. The production ledger now verifies all
**100 migration files**, with zero invalid indexes. During the quiescent switch,
19 critical table fingerprints matched before and after migration, covering users,
questions, storage, progression balances/ledger/rewards, wallets, and tournament data.
Historical match analytics were backfilled as intended.

Final production counts: **442 users, 27,520 questions, 62 topics, 2 tournaments,
and 60 match-history records**. No local test database, load-test users, or synthetic
rehearsal questions were uploaded. Production question content was not cleaned up
or replaced. Browser verification used an existing administrator account, whose
canonical identity was checked directly in the database first.

Restricted backups are in `/home/quizup/deploy-backups/bk-20260923-01`, with copies of
both database dumps under `/home/ikbol/deploy-private/bk-20260923-01` locally. They
include the initial dump, final `database-at-switch.dump`, previous runtime and
configuration, container inventory, configuration hashes, and current private
service configuration. The final dump is 28,775,816 bytes, SHA256
`6cfc4bf51bd2ea43d19f6c503b6d83716a8cc39be8ceae62e91f2e73e2b2fe98`.

The controlled switch ran from **17:41:45 to 17:42:49 UTC**, about 63.5 seconds.
Active matches were checked immediately before stopping the old runtime. This was
a brief maintenance switch, not a zero-downtime live-match migration.

## Additional fixes found during acceptance

1. The admin question contract rejected optional null explanations returned by the
   server. It now normalizes null/missing explanations to an editable empty string.
   The rehearsal's eight synthetic questions exposed this; existing production
   questions were unchanged. Three regression tests cover valid and invalid values.
2. Reading ranked-reset status before the first coordinated reset returned HTTP 500.
   The read RPC now returns null, and the admin accepts that state. Explicit unknown
   job IDs and mutation paths remain strict. Server and admin regressions cover this.
3. The old private HTTP service key equaled the public client key embedded in the
   frontend. The backend and workers now use a separate randomly generated private
   key from the release's **`.env.runtime`**. The public client key, login credentials,
   session signing keys, and other apps' settings remain unchanged. Live verification
   returned **200** with the private key and **401** with the public key for a service
   health RPC. The final frontend scan found no embedded private credentials.

## Verification and limits

- Server: **533 passed**, zero failures; 54 opt-in tests skipped in the standard suite.
- Admin: **112 passed**, plus lint, TypeScript, and production build. Player lint,
  TypeScript, build, and 40 tournament tests passed.
- Final regular runtime on the migrated production clone: **seven functional groups**
  passed, including registration/login, a real ranked match, MMR/results/history,
  admin reads, and practice XP with a balanced ledger.
- Browser acceptance: **22/22 on the clone and 22/22 live**, with real WebSockets,
  mobile player navigation/session restoration, admin operations views, tournament
  list/detail/setup, and actual player question rendering inside the admin preview.
  The final live run had no failed HTTP responses, failed application requests, or
  JavaScript errors. One background audio request was canceled during navigation.
- A separate existing-session check at **17:52:18–17:52:42 UTC** loaded friends,
  notifications, tournaments, and community, then kept the page open for 18 seconds.
  All **32 RPC requests returned HTTP 200**, with a real WebSocket, zero failed
  requests, and zero requests pending at closure.
- Deployed frontend files, runtime hash/version, configuration mounts, and all
  configured service health checks were verified. Older hashed frontend assets
  remain available for clients open across the switch.

Live browser navigation/closure produced backend cancellation/timeout log bursts;
these are retained for review rather than claiming the runtime log was empty.
The initial review counted 48 chained error entries at 17:43:12–14 and 17:44:00 UTC.
PostgreSQL reported two statements canceled by the requester, zero password
authentication failures, and zero fatal errors. No further runtime errors appeared
through the **17:56:17 UTC** review, including both final browser checks; all
configured service health checks remained healthy. The background audio asset
returned HTTP 200 in a direct check and completed successfully with HTTP 206 in
the stable-session check. An intermediate browser rerun encountered local
`ERR_NETWORK_CHANGED` errors during rehearsal network cleanup; the final check
after cleanup passed. Evidence is retained under `logs/deploy-20260923/` and with
the remote release, particularly `frontend-browser-production-final.json`,
`frontend-browser-production-targeted-stable-session-final.json`, and
`final-runtime-observation.json`.

No production load test or real-device Telegram/payment/provider test was performed.
The VPS has four CPUs and about 4 GB RAM shared with other apps; the local native
2,500-match result is not a VPS capacity guarantee. Pre-existing question-content
validation warnings remain outside the requested content scope.

## Operations and recovery

The private environment overlay is required. For a targeted future operation, use
the existing Compose project and both environment files:

```bash
docker compose -p docker \
  --env-file /opt/quizup/beneficial-knowledge/.env.production.ready \
  --env-file /home/quizup/releases/bk-20260923-01/.env.runtime \
  -f /opt/quizup/beneficial-knowledge/docker/docker-compose.prod.yml \
  -f /home/quizup/releases/bk-20260923-01/compose.release.yml \
  ps
```

The backup directory contains `rollback-ui.sh`, which restores only the September
20 frontend images while keeping the current compatible runtime, private service
key, schema, and new writes. Do not restore an older database/runtime automatically
after new writes have started. Prefer a forward fix; database recovery requires a
separate restored copy and reconciliation of writes since the backup.

Operational notes were added after the application snapshot. The snapshot and
verification manifests are preserved with the release; private keys, database
dumps, and browser session credentials remain outside version control.
The isolated local rehearsal containers, networks, and database volume were removed;
normal local services, release images, evidence, and backups were preserved.
