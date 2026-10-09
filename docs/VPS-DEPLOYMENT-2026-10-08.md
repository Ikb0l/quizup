# QuizUp seasons deployment — 8 October 2026

Release `bk-20261008-seasons` is live at [app.quizupuz.chat](https://app.quizupuz.chat), with [Admin → Seasons](https://admin.quizupuz.chat/seasons). Nakama 3.21.1 reports runtime `1.0.0+545820581904689d`.

The release includes seasons, standings, permanent cosmetics and reward reveals, championship administration, online finals, private tournament question banks, and the reviewed client recovery and mobile layout fixes. The independent season worker is running and its database heartbeat and container health check pass.

**Season publication, admissions, accounting, grants, inbox delivery and player visibility remain disabled at their initial settings.** No public season or championship was created. Configure the first competition and enable the required service controls in Admin before publishing. Ordinary gameplay admissions are open. Existing XP, community and AI settings were preserved; AI generation remains disabled.

## Verification and preservation

- Applied **18 migrations, 120–137**. All **136 migration files** pass checksum verification, including a second run applying zero migrations.
- Restored a fresh production backup into an isolated database before applying the new schema. The actual release runtime passed authenticated draft creation, preview, publication retries, worker activation, cancellation, player permission checks and reward/honor reads there.
- Two synthetic players completed a real ranked game in the copied production Autotest bank: **15 questions per player, 14 required-image downloads and two accepted results**. Maximum measured RPC durations were 1,092 ms for the topic catalogue, 294 ms for matchmaking, 202 ms for an image and 76 ms for results. No synthetic games or accounts were created in production.
- The final server regression run passed **734 checks**, with 81 opt-in cases skipped. **18 separately enabled online-final and privacy SQL checks** passed. Server, client and Admin production builds and the final project type/lint checks passed. The earlier full feature review is recorded in [season verification](plans/seasons/VERIFICATION.md).
- Staged and public browser checks passed for login/registration, season service controls, the unsaved draft editor and cosmetic artwork, tournament navigation, existing player session restoration, Home/topics/profile/season routes and real WebSocket traffic. Viewports covered 320, 390, 1280 and 1440 pixels as applicable. All 26 sound effects loaded and decoded. Final runs had no JavaScript errors or failed application responses.
- All **542 public frontend files** and the loaded runtime bundle matched their release hashes. The previous **743 player and 566 Admin hashed assets** remain available for already-open clients. Entry HTML is not cached.
- The deployment preserved **485 users, 56,466 questions, 43,120 active questions and one tournament**. Critical table fingerprints matched before and after the migration/switch, including user and question rows, image content, wallets, progression balances/ledger and tournament data.
- All **34 unaffected containers** retained their IDs and start times. Shared proxy configuration, base Compose configuration and existing environment files were unchanged. PostgreSQL and Redis were not replaced.
- Final public API checks on all three domains returned the expected healthy runtime. Active matches, pending accepted results, pending progression and unbalanced XP counts were zero. Thirteen historical ownership references had no recent activity and were left intact. The final observation at 02:37:16 UTC recorded zero runtime error/fatal entries.

The controlled switch lasted **170.07 seconds**, starting at 02:29:46 UTC. It drained ordinary game admissions, gated only QuizUp's localhost proxy ports, took a final backup, applied migrations and checked the replacement services before reopening traffic.

## Performance correction found in the production-copy rehearsal

Per-question privacy checks made catalogue loading and cache warmup slow on the real question bank. Migration 136 adds an index covering all content copies, including invalid or inactive private copies. Migration 137 introduces a batch catalogue query that evaluates topic ancestry and reserved content once per read; public catalogue/count/cache queries and season validation now use it. The final admission check still runs under the existing privacy lock.

The corrected clone warmed up in **36.87 seconds**, compared with 150.09 seconds for the earlier candidate. A grouped count over the full public catalogue measured **512 ms**; earlier per-question checks took about 1.4–2.1 seconds for a 200-question sample. Regression checks cover topic/ID boundaries, inherited privacy, duplicate content, invalid private copies and consistency with the point checks. These measurements are functional performance evidence, not a production concurrency guarantee.

## Release and recovery

- Release: `/home/quizup/releases/bk-20261008-seasons`.
- Backup: `/home/quizup/deploy-backups/bk-20261008-seasons`.
- Restricted local backup copies: `/home/ikbol/deploy-private/bk-20261008-seasons`.
- Evidence: `logs/deploy-20261008-seasons/` and the remote release directory.
- Final backup: `database-at-switch.dump`, **135,076,001 bytes**, SHA256 `d1d700c482f6b602c6950ebbf9f078de58109b2ac38cd6ef1f92d7c1545ce070`. The local copy matched and passed `pg_restore --list`. The earlier production backup was actually restored for rehearsal.

Targeted operations use the existing Compose project, both private environment files and the new overlay:

```bash
docker compose -p docker \
  --env-file /opt/quizup/beneficial-knowledge/.env.production.ready \
  --env-file /home/quizup/releases/bk-20260923-01/.env.runtime \
  -f /opt/quizup/beneficial-knowledge/docker/docker-compose.prod.yml \
  -f /home/quizup/releases/bk-20261008-seasons/compose.release.yml \
  ps
```

The release contains `compose.frontend-rollback.yml`, which restores the previous frontend images while retaining the compatible new runtime, workers and schema. Use it in place of `compose.release.yml`, targeting only `client admin` with `up -d --no-deps --no-build --pull never`. Prefer a forward backend fix. Restoring a database is a separate recovery operation requiring reconciliation of later writes; the switch-time dump includes the temporary closed gameplay-admission flag.

The candidate frontend/runtime containers, isolated database and temporary maintenance rules were removed after verification. Release images, source/artifact manifests and backups are retained. Documentation was updated after the application snapshot. This deployment did not push GitHub changes, publish a season, test physical iOS/Android Telegram clients or establish a production player-capacity limit.
