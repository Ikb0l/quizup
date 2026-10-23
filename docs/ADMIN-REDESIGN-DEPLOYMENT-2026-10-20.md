# Admin redesign deployment — October 20, 2026

Deployed to [Admin](https://admin.quizupuz.chat) at **2026-10-20 15:55 UTC** following the owner's explicit deployment instruction.

Only `beneficial-knowledge-admin-prod` changed, to **`bk-admin:20261020-admin-redesign`**. The player remains `bk-client:20261014-play-picker-charcoal`; Nakama remains on runtime `1.0.0+interactions-20261013`. The other **42 containers** retained their IDs and start times.

The current release overlay is `/home/quizup/releases/bk-20261020-admin-redesign/compose.release.yml`. It retains the existing runtime and worker mounts. Base Compose files, environment files, backend settings and database schema were not changed by this deployment. No migration or content update was run.

## Verification

- Rebuilt the frozen Admin source with existing production configuration, same-origin API proxying and the public player preview URL.
- TypeScript and production build passed. All 905 frozen source files still matched the workspace after deployment.
- Checked the built output for private credentials and test-fixture identifiers; none were present.
- Verified the isolated candidate, including Nginx configuration, API connectivity, current assets and retained assets.
- Candidate and public browser checks both passed: existing-account login, session restoration, dashboard, questions, topics, Home composer, players, seasons, tournaments, reports, fair play, settings, jobs and audit log.
- Phone checks passed at 390 px, including navigation, Escape handling and focus restoration. Browser checks produced no runtime errors or failed HTTP responses.
- All **219 public Admin artifacts** matched the release hashes; **940 older hashed assets** remain available for already-open sessions. HTML is served without caching.
- Admin, player and API proxy health checks passed. The player entry document and runtime bundle matched their previous hashes.
- Final Admin, player and Nakama container health was `healthy`. The temporary candidate container and SSH tunnel were removed.

The browser verification used an existing account and read operations. It did not publish content, change settings, run maintenance actions or test destructive workflows against production. The implementation's 307 passing Admin tests and broader fixture coverage are documented in the [redesign record](ADMIN-REDESIGN-2026-10-20.md). Physical-device acceptance remains untested.

## Evidence and rollback

Local receipts, manifests, scripts, screenshots and browser results are under `logs/deploy-20261020-admin-redesign/`. Server receipts and the immutable source/artifacts are under `/home/quizup/releases/bk-20261020-admin-redesign/`.

Rollback uses the previous image and overlay in `/home/quizup/deploy-backups/bk-20261020-admin-redesign/compose.previous.yml`:

```bash
docker compose -p docker \
  --env-file /opt/quizup/beneficial-knowledge/.env.production.ready \
  --env-file /home/quizup/releases/bk-20260923-01/.env.runtime \
  -f /opt/quizup/beneficial-knowledge/docker/docker-compose.prod.yml \
  -f /home/quizup/deploy-backups/bk-20261020-admin-redesign/compose.previous.yml \
  up -d --no-deps --no-build --pull never admin
```

This restores `bk-admin:20261013-fixed-layout`. No database restoration or backend restart is needed for this UI rollback. This deployment did not push the redesign to GitHub.
