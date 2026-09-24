# Standalone QuizUp UI deployment — September 24, 2026

Release **bk-20260924-01** serves the updated [player](https://app.quizupuz.chat)
and [admin](https://admin.quizupuz.chat). It includes the September 24 motion/mobile
work, topic contrast/actions, tournament editor, gameplay effects, bolder Nunito
questions and shaded/animated vertical score bars. The established match layout
and leader flames are retained.

## Scope and isolation

- Release directory: `/home/quizup/releases/bk-20260924-01`.
- Images: `bk-client:20260924-01` and `bk-admin:20260924-01`.
- Frozen source: **1,356 files**; frontend artifacts: **248 files**.
- Backend and Docker sources match the September 23 release exactly. The only
  effective Compose changes are the player and admin image references.
- Nakama remains **3.21.1**, runtime **1.0.0+da1ea5ce83c6c9cd**, with the existing
  five-tick match loop and maintenance workers.
- Runtime SHA256 remains
  `3a1d488368aafe884c61c2399020afa48da6704f678d14cc9dbd49f4d480571d`.
- Runtime/worker mounts and the private environment still reference
  **bk-20260923-01**. Keep that release directory: it is still in active use.
- **39 existing containers**, apart from the two frontends, retained their IDs
  and start times. This includes Nakama, PostgreSQL, Redis, maintenance workers
  and every other application. Eight protected configuration/runtime files matched.
- Nine other HTTP routes retained their previous status/redirect behavior. The
  shop root already returned 404 before this release; that result is unchanged.
- No schema migrations, data replacement, backend restart, shared proxy edits,
  Docker-wide operations or production load tests were performed.

## Validation

Builds ran locally from a frozen source copy with the production public settings.
Private environment files stayed outside images/source archives. An artifact scan
found no embedded private credentials. Images extend the live frontend filesystems.
Checksum checks verified 153 player files, 95 admin files and 84 retained previous
hashed assets not present in the new builds. Both public entry documents match
the new release and prohibit caching.

- **187 client unit tests**, **113 admin unit tests**, both lint checks and both
  production builds passed on the frozen source.
- The preceding UI pass passed 24 focused gameplay/mobile/image browser checks;
  broader UI validation is recorded in the linked delivery notes.
- **22 browser checks passed on the exact staged images**, using private VPS
  ports through an SSH tunnel and the production backend.
- **22 browser checks passed through the public domains** after switching, with
  zero failed responses, failed requests, canceled requests or JavaScript errors,
  and two real WebSocket connections.
- Coverage includes an existing mobile session/restoration, Home, topics,
  tournaments, profile, community, admin operations/settings/jobs, question preview,
  tournament detail/setup, and mobile horizontal fit.
- Browser checks used an existing administrator identity confirmed by a read-only
  database query. They did not create tournaments, change questions or start a
  synthetic production match. The earlier complete practice-match test was local.
- At **14:56:12 UTC**, all configured standalone health checks passed, the database
  and schema were healthy, and Nakama had **zero error/fatal/panic log entries**
  since the successful switch. Physical mobile-device tests remain separate.

## Switch and recovery

The successful switch ran from **14:53:12 to 14:53:35 UTC** (22.09 seconds including
verification). Zero active matches were confirmed immediately beforehand. This was
a frontend container replacement, not a zero-downtime claim; Nakama stayed running.

An earlier attempt automatically rolled back because the checker read only the
first of two `Cache-Control` fields on the public admin response. Caddy sends
`no-cache`; nginx also sends `no-cache, no-store, must-revalidate`. The checker now
combines all fields. No app/proxy change was needed. The successful rollback and
reason are preserved in the remote `attempt-01-rolled-back/` directory. The retry
also waited for an idle window when a live match was in progress.

Backups: `/home/quizup/deploy-backups/bk-20260924-01`. They include prior HTML and
configuration, container inventory, protected hashes and a fresh **29,733,756-byte**
PostgreSQL dump. The private local copy matched its SHA256 and passed a
`pg_restore --list` inventory check; no database restore was necessary. Dump hash:
`e57573b19cc3439fbad48d09ab4d221a07aa23c7c85660a38182c9a92c4cc9b3`.

Targeted operations require the existing project and both environment files:

```bash
docker compose -p docker \
  --env-file /opt/quizup/beneficial-knowledge/.env.production.ready \
  --env-file /home/quizup/releases/bk-20260923-01/.env.runtime \
  -f /opt/quizup/beneficial-knowledge/docker/docker-compose.prod.yml \
  -f /home/quizup/releases/bk-20260924-01/compose.release.yml \
  ps
```

Frontend rollback, preserving the backend, database and new writes:

```bash
/home/quizup/deploy-backups/bk-20260924-01/rollback-ui.sh
```

Evidence is in local `logs/deploy-20260924/` and the remote release. Private local
build/archive/backup files are in `/home/ikbol/deploy-private/bk-20260924-01`.
Credentials and browser identity proof remain restricted and outside version
control. Source/artifact manifests are preserved; operations notes were added
afterward. The GitHub `production` branch was synchronized after deployment with
the same frontend source, regression coverage and these recovery notes.

Related notes: [client UI work](CLIENT-MOTION-MOBILE-2026-09-24.md),
[match effects](MATCH-EFFECTS-2026-09-24.md),
[backend deployment](VPS-DEPLOYMENT-2026-09-23.md).
