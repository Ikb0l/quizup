# Parent rating deployment — October 12, 2026

The parent rating option is live at [Admin → Topics](https://admin.quizupuz.chat/categories). Release `bk-20261012-parent-rating` runs backend `1.0.0+4c03d02e0ade7824` and image `bk-admin:20261012-parent-rating`; the player image and worker script mounts remain on the preceding competition-integrity release.

Choose the parent’s Competitive rating, select **Apply this rating policy to all subtopics**, and save. Nested and archived subtopics inherit the policy and future parent changes. Global ranked continues to affect both global and topic ratings. A published-season dependency prevents incompatible changes; the entire save rolls back. The deployment did not change topic policies or publish seasons.

Migration 171 applied once; all 170 migration files pass checksum verification. The frozen release contains 2,021 source files and 215 artifacts. The production Admin serves 213 matching files and retains 749 previous hashed assets. All nine application services are running and configured health checks pass. The unchanged player plus 34 unrelated containers retained their IDs and start times.

Verification used the actual production builds on Nakama 3.21.1 and a restored PostgreSQL 15 database: 17 focused frozen-runtime tests, nine database checks, and ten browser checks passed. The staged browser caught a timing issue when accepting a conflict revision before refresh completed. The final UI disables review/save during that refresh; nine focused Admin tests, targeted lint and the production Admin build passed afterward. The final staged browser retry passed. Earlier full suites passed 303 Admin and 823 server tests (93 fixture-dependent skips).

Live browser checks passed existing-admin authentication, the new checkbox at 1440/390/320 pixels, season/fair-play navigation and no mutation requests. Existing-account player checks passed Home, topics, tournaments, profile and season pages, 27 RPCs, and real WebSocket traffic with no failed app responses or browser errors. One unrelated live topic-edit attempt was rejected with `SEASON_PUBLISHED_TOPIC_DEPENDENCY`; its three error-level log entries describe the same expected business-rule rejection, not a runtime outage.

The controlled switch started at 17:17:13 UTC and access reopened after 378.71 seconds. The initial post-restart comparison stopped because the championship worker changed only `automation_reason` to `admissions_paused` and advanced `automation_checked_at` while admissions were temporarily closed. All other championship fields and the other eleven protected tables matched. After confirming the expected worker behavior, the prior admission setting was restored and the maintenance rules removed. No database restore or business-data rewrite was performed. Ordinary admissions and all six season control flags retain their prior enabled values.

Backup: `/home/quizup/deploy-backups/bk-20261012-parent-rating/database-preflight.dump`, 174,133,631 bytes, SHA256 `c898915fe0da1633f4745010989c5d78a46c4fc4e99b8e24619a988cb1f8dc04`. This fresh backup was actually restored for rehearsal; its restricted local copy at `/home/ikbol/deploy-private/bk-20261012-parent-rating/` matches the hash and passes archive listing. Migration 171 only adds a function; a second full dump during the switch was unnecessary. Evidence is in `logs/deploy-20261012-parent-rating/` and the remote release directory.

Use the existing Compose project with both environment files and the new overlay:

```bash
docker compose -p docker \
  --env-file /opt/quizup/beneficial-knowledge/.env.production.ready \
  --env-file /home/quizup/releases/bk-20260923-01/.env.runtime \
  -f /opt/quizup/beneficial-knowledge/docker/docker-compose.prod.yml \
  -f /home/quizup/releases/bk-20261012-parent-rating/compose.release.yml ps
```

`compose.admin-rollback.yml` restores the previous Admin image while retaining the new backend; target only `admin` with `up -d --no-deps --no-build --pull never`. For a backend rollback, the previous competition-integrity overlay can restore only `nakama admin` while retaining additive migration 171, followed by a client nginx reload and readiness checks. Keep the prior release because worker mounts still depend on it. Do not restore the database merely to revert this UI/function release. No GitHub push was performed.
