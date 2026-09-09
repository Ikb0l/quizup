# Standalone VPS deployment — 2026-09-06

**Superseded by the [September 9 deployment](VPS-DEPLOYMENT-2026-09-09.md).** This record describes the earlier release; use the newer record for active images, source, backup and rollback.

**Later production hotfix:** [Tournament start incident and verified fix](plans/tournaments/PRODUCTION-START-FIX-2026-09-06.md). Backend release `/home/quizup/releases/bk-tournament-fix-20260906-01` supersedes the original backend; frontend images are unchanged. Migration 049 is now required. Championship was repaired and started through the real admin UI. The original rollback predates this fix.

For remaining product work and next-session priorities, read [Continue here](CONTINUE-HERE.md).

The current working tree, including new untracked application files and assets, was deployed to the standalone app. Existing production credentials, database, Redis, reverse proxy, ports, and school-management services were preserved.

- App: https://app.quizupuz.chat
- Admin: https://admin.quizupuz.chat
- API: https://api.quizupuz.chat
- SSH: `ssh quizup-vps`
- Release source and compiled artifacts: `/home/quizup/releases/beneficial-knowledge-20260906-01`
- Current frontend images: `bk-client:20260906-02`, `bk-admin:20260906-02`
- Existing production configuration: `/opt/quizup/beneficial-knowledge/.env.production.ready`
- Active backend bundle: `/opt/quizup/beneficial-knowledge/server/build/index.js`
- Backend SHA-256: `30f55bc09cbdeecf88b5033ff52dd33916eee8a2a4840df27b2c6352730d43b0`
- Backup: `/home/quizup/deploy-backups/bk-20260906-01`

The release directory is the authoritative updated source. The original project directory retains the production configuration and backend bind mount; its other source files are the previous version. Do not rebuild from that old source or run its generic deployment script. The running frontend containers use the original compose file plus the release's `compose.release.yml`, under the existing `docker` compose project.

## Changes and data

The redesigned client, updated admin settings, and latest game/tournament runtime are live. All modes use a 3-second preparation countdown and a 1-second reveal delay, editable in Admin → Game Settings. Only the `flow_pacing_profiles` configuration record was changed for pacing.

All 48 migration files matched production. The runtime-lock, waitlist, and tournament progression schema was present, so no migrations were run. Existing totals stayed at 435 users, 27,520 questions, 62 categories, and one tournament. The local development database and credentials were not uploaded.

## Verification

Client, admin, and Nakama health checks passed. Public HTTPS endpoints responded successfully. Existing admin account authentication and session verification passed. Browser checks verified the authenticated home, the admin's 1-second setting, and WebSocket data through the public app origin, with no JavaScript errors or failed application requests. Mobile pages rendered without horizontal overflow. A missing default favicon was replaced in both applications.

Every other running container retained its ID and start time, including all school services and the standalone PostgreSQL/Redis containers. The school public endpoint remained available. There were no connected players before the game server restart. A full production multiplayer match was not played; gameplay and timing tests were performed locally before deployment.

## Rollback

On the VPS:

```bash
bash /home/quizup/deploy-backups/bk-20260906-01/rollback.sh
```

This restores the old backend bundle, frontend images, and pacing configuration, retaining the live database and any subsequent user activity. The verified PostgreSQL custom-format dump is `database.dump`; its archive listing is `database-contents.txt`. Full previous source/configuration/runtime files are in `source-and-runtime.tgz`. Restoring the database is a separate recovery operation and is not part of normal rollback.

Previous frontend assets were retained in the new images for existing browser tabs. Rebuilding the release uses production frontend settings, never the local development environment.
