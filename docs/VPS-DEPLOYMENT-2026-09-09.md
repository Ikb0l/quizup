# Standalone QuizUp deployment — September 9, 2026

The user explicitly authorized updating the existing VPS and reiterated that only standalone QuizUp could be changed. The current client, admin and Nakama runtime are deployed, including the local reliability, profiles/following, reporting, complete chat, reference UI, gameplay polish and player-name changes.

## Active release

| Item | Value |
| --- | --- |
| App | https://app.quizupuz.chat |
| Admin | https://admin.quizupuz.chat |
| API | https://api.quizupuz.chat |
| Source and built artifacts | `/home/quizup/releases/bk-20260909-01` |
| Client image | `bk-client:20260909-02` |
| Admin image | `bk-admin:20260909-02` |
| Backend bind mount | `/opt/quizup/beneficial-knowledge/server/build` |
| Backend SHA-256 | `422ea1f04e37f433aef42825348ffe9101a89ff23c67828e3132d78b8e0cde94` |
| Production configuration | `/opt/quizup/beneficial-knowledge/.env.production.ready` |
| Backup and rollback | `/home/quizup/deploy-backups/bk-20260909-01` |

SSH used the existing key through `quizup@46.8.176.30`; no SSH/password/sudo configuration changes were needed. The existing `docker` compose project, production environment and base compose file remain in place. The active frontend override is the new release's `compose.release.yml`.

The release contains tracked and untracked source files, dependency lockfiles, `source-manifest.json` and `artifact-manifest.json`. Dependencies were installed with `npm ci`, and builds were produced in an isolated local release directory using production frontend settings. Local databases, development login settings and private environment files were excluded from the release. The old project directory still contains stale source; do not rebuild the app from it.

## Data and isolation

All previous 49 migration files matched production. Only migrations **050–059** were applied, for atomic season finalization, notification pagination, history archives, reporting, player follows and direct chat. Migration 051 now uses `CREATE INDEX CONCURRENTLY` and runs outside a transaction. The other nine additions ran in one transaction with bounded lock and statement timeouts.

Before production changes, a custom-format database backup was taken, its archive listing verified, and the full backup restored into a temporary local PostgreSQL container. The ten migrations and schema checks passed there first. That rehearsal container had no external network or published port.

Production checks retained **436 users, 27,520 questions, 62 categories, two completed tournaments and 21,729 notifications**. New schema checks found 16 stickers, 5,276 supported reaction forms, 10 report reasons and no invalid indexes. Legacy match-history storage visibility was tightened by migration 052 as designed; histories remain available through authenticated RPCs.

There were zero active matches before the switch. Only standalone client/admin were recreated, and standalone Nakama/tournament maintenance were restarted. **All 34 unaffected containers retained their IDs and start times**, including every other app and standalone PostgreSQL/Redis. No Caddy, school-service, other-app, or shared host configuration was changed. The existing school `/learn` redirect was compared before and after and remained identical; its destination was not repaired or reconfigured.

## Verification

- Fresh source snapshot: server **298 passed / 27 opt-in skipped**, client **90 passed**, admin **46 passed**. Server/client/admin builds and client/admin lint passed.
- Public app, admin and API returned HTTP 200. Served frontend HTML matched the release artifacts, and old hashed assets remained available for existing tabs.
- Existing administrator login passed, followed by reports/reasons, tournaments, game settings and home-control screens.
- The same authenticated account restored its player session. Home, profile, People, Topics, Rankings, tournaments, Activity, chat and the new name-preview editor rendered without horizontal overflow at 390px. Real WebSocket traffic and the sticker catalogue succeeded.
- Browser verification reported zero JavaScript errors and zero failed app responses. Five standalone service health checks passed; tournament maintenance was running. Final runtime log checks found no errors.

The first frontend packaging attempt copied static files with mode `0600` because the extraction process used a private umask. Public pages returned 403 despite the static health endpoint passing. The previous frontend images were restored while the images were corrected with explicit public read/traverse permissions. Actual HTML routes and entry assets were then checked in temporary containers before activating the final `20260909-02` images. Future releases must probe a real page and its assets, not only `/health`.

Production verification did not send messages, play a full match or modify other users' profiles. Those interactions were previously exercised locally. The restored local database copy was removed after verification.

## Rollback and next release

```bash
ssh quizup-vps
bash /home/quizup/deploy-backups/bk-20260909-01/rollback.sh
```

This restores the immediately preceding tournament-fixed backend and September 6 frontend images while preserving the production database and new activity. New additive schema remains in place. A full database restore is a separate recovery operation, not routine rollback. Earlier September 6 rollback scripts predate the tournament hotfix and should not be substituted.

Preserved evidence on the VPS includes `deployment-result.json`, `verification-result.json`, `frontend-http-probes.json`, migration hashes/logs and manifests. Ignored local evidence includes `logs/vps-*-tests.log`, build/lint logs, `vps-schema-rehearsal.json`, `vps-http-before.json`, `vps-http-after.json`, `vps-browser-after.json` and screenshots. Credentials are excluded from this document and those public verification summaries.
