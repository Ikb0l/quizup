# Standalone QuizUp deployment — September 20, 2026

The current local player, admin and Nakama application source is deployed at [app.quizupuz.chat](https://app.quizupuz.chat), [admin.quizupuz.chat](https://admin.quizupuz.chat) and [api.quizupuz.chat](https://api.quizupuz.chat). This replaces the September 14 standalone release. Community reading and writing are enabled through the audited administrator policy API; existing trust, moderation, topic and privacy defaults are retained.

## Release and scope

- Frozen source and artifacts: `/home/quizup/releases/bk-20260920-01`.
- Frontend images: `bk-client:20260920-01`, `bk-admin:20260920-01`.
- Live runtime bind: `/home/quizup/releases/bk-20260920-01/server/build` → `/nakama/data/modules/build`. **The old `/opt/quizup/beneficial-knowledge/server/build` is no longer the live runtime.**
- Runtime version: `1.0.0+20260920-01`; bundle SHA256: `df79e1354440258d36027e435b243bad3f9e6acbad5b5c28ce1f641532abd5c7`.
- Compose project remains `docker`. Use the existing `/opt/quizup/beneficial-knowledge/docker/docker-compose.prod.yml`, private `/opt/quizup/beneficial-knowledge/.env.production.ready`, and this release's `compose.release.yml` together. Target only the standalone services with `--no-deps --no-build`.
- Runtime, player, admin and the two existing maintenance workers were updated. All **34 unaffected containers** retained their IDs and start times, including standalone PostgreSQL/Redis and every other application's containers.

The source snapshot includes tracked and untracked implementation files, not just Git HEAD. **1,227 source files and 453 artifacts** passed checksum verification; live frontend files and runtime match the frozen build. Documentation added after deployment is recorded separately. Local development and production retain their own credentials, endpoints and databases. GitHub synchronization followed deployment on the existing private `Ikb0l/beneficial-knowledge` repository’s `production` branch. Application source matches the deployed snapshot; the repository also includes these deployment notes and the updated handoff. Runtime secrets, uploaded media and database backups remain outside Git.

This release includes the reliability fixes, topic communities and photo feeds, match presentation/two-second reading, image questions, admin publishing/drafts/imports/history/exports/tournament content snapshots, and topic image upload/crop/library/group navigation. No application-code change was needed during deployment.

## Database and preserved data

The production PostgreSQL 15 backup was restored into an isolated, resource-limited PostgreSQL 15 container. All **27 new migrations, 065–092 with the intentional numbering gap at 070**, passed there before production application. All **91 migration files** are now recorded and checksum-verified; a check rerun applies zero migrations. There are no invalid indexes.

The older live schema had no checksum ledger. Baseline admission through `064_progression_runtime_delivery.sql` was supported by the September 14 deployment record, equality of all 64 historical migration checksums and the previous live runtime matching its release artifact. A strict first switch check stopped before applying new migrations because `pg_dump`/`pg_restore` reparses seven constant varchar-array casts as equivalent per-element text casts. The old runtime/workers were restored during review. All **2,287 schema entries** were compared; only those equivalent definitions differed. The final baseline pins the exact reviewed live fingerprint. Evidence is retained in `baseline-review.json`, `production-baseline.json` and the migration reports; the application migration runner's safeguards were not relaxed.

Before/after migration fingerprints confirmed unchanged question content, user profiles and progression accounts. Counts remain **436 users, 27,520 questions, 62 topics and 2 tournaments**. Existing questions were not cleaned up, reseeded or replaced.

The owner's max-level fixture remains available: all 62 topic tracks, 30 achievements and 265 reward instances. Final observed XP was 2,552,032; accumulated gameplay and current cosmetic selections were preserved rather than reset to the original fixture values. This remains synthetic test progression, not evidence of ordinary player achievement.

## Deployment-specific fixes

Frontend images explicitly grant read access to public assets after extraction from a restricted release archive. The two mounted maintenance scripts are mode `0644`, allowing the unprivileged worker image to read them. Both fixes are reflected in the retained preparation scripts. Previous hashed frontend assets remain available in the new image layers for open clients during the release transition.

The shared Caddy configuration routes `/admin*` on the player domain to the school app. The new `/admin-preview` endpoint initially matched that prefix. An **exact `/admin-preview` handler on `app.quizupuz.chat`** now points to standalone port 8080. The original Caddyfile was backed up, the candidate validated, and Caddy reloaded without a process restart. Every existing route was retained verbatim; `/learn` routing was checked again. The application environment, base Compose and Nakama configuration files are unchanged. Nakama's release entrypoint also disables shell command tracing, which could otherwise print credentials during startup.

## Verification

- Release builds passed for server, player and admin. The preceding local implementation checks recorded 96 admin tests, 456 server tests, two PostgreSQL tests and 18 browser checks; those were not presented as a new full-suite run during deployment.
- Ten isolated acceptance checks passed against the production database copy, including actual topic image upload/crop/server validation, authenticated admin pages, the real player iframe, community activation, mobile player routes and WebSockets.
- Eight production browser checks passed for administrator login, all 62 topics, responsive topic/image-library/editor views, questions/drafts/imports/tournaments/community/progression/settings, iframe preview, player session restoration, WebSocket traffic and mobile navigation. There were no browser errors or failed application responses in the successful run.
- After community activation, additional live checks confirmed feed/discovery availability, the authenticated profile, and `health_check` reporting `1.0.0+20260920-01` with `databaseAndSchema: true`.
- Client, admin, Nakama, PostgreSQL, Redis and progression maintenance are healthy; tournament maintenance is running. Final runtime inspection found no unexpected persistent failures. One browser-close cancellation produced a three-entry error chain; the same configuration read then succeeded three times in 159/64/63 ms. Its timestamps and follow-up checks are retained explicitly, rather than reporting a completely empty error log.
- Temporary preview/runtime/database containers and their isolated network were removed after verification. The production database/container was never replaced.

Community activation request: `6690bbd3-5d74-4dcb-a95b-13620d112ed5`. No posts/messages were sent to production users for testing. Real-device Telegram testing and production capacity/load testing were not performed in this deployment. Deferred AI/payment/push features were not activated.

## Recovery and evidence

Restricted backups are under `/home/quizup/deploy-backups/bk-20260920-01`:

- Initial database dump, final quiesced `database-at-switch.dump`, and the retained first-attempt snapshot.
- Previous runtime/configuration archive, previous backend build, container inventory and configuration hashes.
- `Caddyfile.before-preview`, containing the original shared routing configuration.
- `rollback-ui.sh`, a scoped recovery command that restores the previous player/admin images while retaining the compatible new runtime, workers, schema and user writes.

**Do not restore an older database or runtime automatically after new writes have started.** Prefer a forward runtime fix against the verified migration ledger. If database recovery is necessary, restore a backup into a separate database first, validate it, and account for writes made since that backup before any switch. Retain both release images and backups; do not run broad Compose shutdown, pruning or source-sync scripts on this shared VPS.

Deployment scripts, browser reports and screenshots are retained locally under ignored `logs/deploy-20260920/`; operational reports are also saved with the remote release. This document and the verification summaries omit credentials; private runtime/configuration backups must remain restricted.
