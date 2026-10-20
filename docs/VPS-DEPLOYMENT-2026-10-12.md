# QuizUp competition integrity deployment — October 12, 2026

Release `bk-20261012-competition-integrity` is live at [the player app](https://app.quizupuz.chat), [Admin → Seasons](https://admin.quizupuz.chat/seasons) and [Admin → Fair play](https://admin.quizupuz.chat/fair-play). Nakama 3.21.1 reports runtime `1.0.0+cefda3e9c99f920f`.

The release includes the October 12 large-bank and season setup repairs, the lifecycle/reward interface follow-up, ranked account eligibility, the optional recent-opponent preference, and the private fair-play review queue and worker. It includes the existing first-answer flash correction from the October 10 client release. Fixed ±30 ratings, matchmaking ranges, and separate season/tournament policies remain intact. Fair-play findings do not automatically change ratings, ban accounts or hold seasons.

**Existing season drafts remain unpublished.** All six production season service controls retain their enabled settings; ordinary gameplay admissions are open. Topic policies, questions, private banks, drafts, AI configuration and other application settings were preserved. The current active public topics are topic-rated; a global season needs a suitable global-rated public topic, and an online final needs a valid private bank and future schedule. The rehearsal used a synthetic global topic only in its disposable database. No synthetic account, question or event was transferred into production.

## Verification and preservation

- Applied five additive migrations, **166–170**. All **169 migration files** pass checksum verification; repeating the production migration runner applies zero migrations.
- Restored a fresh production backup into an isolated PostgreSQL 15 database and ran the actual release on Nakama 3.21.1. The migrations preserved fingerprints over the original columns of twelve protected tables.
- The actual browser completed **Setup → Review → Schedule** for **32-player single elimination and 128-player double elimination** finals. It verified missing-topic/bank repair actions, exact insufficient-question diagnostics, draft recovery after reload, and layouts at 320/390/1440 pixels. Rehearsal events were cancelled afterward.
- Two synthetic players completed a real WebSocket match: **3 regulation questions plus 15 overtime questions each**. Both accepted results completed, the draw changed neither rating, and recent-opponent history was stored privately. The copied smoke runner initially assumed regulation-only length; its assertion was updated for overtime and both already-completed results were verified again through actual player RPCs.
- Actual runtime checks rejected an explicitly flagged test account from ranked admission, denied an ordinary player access to private fair-play data and worker execution, and allowed the administrator and authenticated worker to use their respective endpoints.
- The frozen release builds passed, source hashes matched all **2,017 captured files**, and **56 focused frozen-runtime regressions** passed. Earlier integrated verification includes 810 passing server tests, 299 Admin tests, 177 focused admission/season checks and native gameplay/scanner/browser proofs; default opt-in skips are documented separately in [ranked verification](plans/ranked-integrity/VERIFICATION.md). Full season and championship lifecycle evidence is in [season verification](plans/seasons/VERIFICATION.md).
- Public browser checks passed login/registration, deep-link preservation, existing-account session restoration, Home/topics/tournaments/profile/season navigation, real WebSockets, Admin season/tournament controls and the fair-play queue. Viewports covered 320/390/1280/1440 pixels as applicable. All 26 sound effects loaded and decoded. The checks had no uncaught browser errors or failed application responses.
- All **549 public frontend files**, the loaded runtime bundle and frontend proxy configurations matched release hashes. Previous **922 player and 691 Admin hashed assets** remain available to open clients. Entry HTML is not cached. Readiness passed through all three public domains; runtime error/fatal entries were absent during public verification.
- Preserved **491 users, 98,048 questions, 21,045 active questions and one tournament**. Protected original-column fingerprints matched across production migration and switch for users, questions/images/categories, wallets, progression accounts/ledgers, tournaments/participants/matches, seasons and championships.
- All **34 unrelated containers** retained their IDs and start times. Shared proxy configuration, base Compose configuration, private environment files, PostgreSQL and Redis were preserved.

## Recovery of existing pending results

Preflight found six older accepted matches whose leaderboard effects repeatedly failed because newly active ELS topics had no native leaderboards. Their outcomes and rating effects were already committed. Starting the new runtime created the missing boards through existing initialization logic.

The isolated production-copy rehearsal proved that the normal completion worker could finish all six without changing ratings, the twelve original rating receipts, accepted input or saved outcomes. The production switch admitted only that exact verified six-result backlog while requiring no live games or other pending competition/progression work. After restart, the normal worker completed all six. Before/after hashes confirmed that ratings, receipts and saved outcomes were unchanged; no result was deleted or manually rewritten.

The final observation found zero pending accepted results, pending progression, ongoing saved attempts, ready/in-progress fixtures or unbalanced XP. Sixteen historical ownership references had no recent activity and were left intact. The fair-play worker reported fresh healthy coverage with no failed sources or subjects; its final measured queue counts are in `logs/deploy-20261012-competition-integrity/fair-play-observation.json`.

## Switch and recovery

The controlled switch lasted **197.67 seconds**, beginning at **21:26:41 Asia/Tashkent on October 12** (16:26:41 UTC). It paused new games, gated only QuizUp's localhost proxy ports, stopped its workers, took a final backup, migrated and verified replacements before reopening traffic. All nine application services were running afterward and every configured health check was healthy. After rehearsal cleanup, the host had about **8.77 GiB free disk** and **966 MiB available memory**; these observations are not a capacity guarantee.

- Release: `/home/quizup/releases/bk-20261012-competition-integrity`.
- Backup: `/home/quizup/deploy-backups/bk-20261012-competition-integrity`.
- Restricted local backup copies: `/home/ikbol/deploy-private/bk-20261012-competition-integrity`.
- Evidence: `logs/deploy-20261012-competition-integrity/` and the remote release directory.
- Final backup: `database-at-switch.dump`, **173,991,366 bytes**, SHA256 `3a7d829ad8fd826939331927c21ed37e55a64c6a38b876860182eb3842e7f9ba`. Its local copy matches and passes `pg_restore --list`.
- Preflight backup: **173,990,283 bytes**, SHA256 `3008f8e988c392b197aea9299015ba7ec4c4f519b09d154e3e9079712ab88489`. It was actually restored for rehearsal; its local copy also matches and passes archive listing.

Use the existing Compose project and both existing environment files with the new release overlay:

```bash
docker compose -p docker \
  --env-file /opt/quizup/beneficial-knowledge/.env.production.ready \
  --env-file /home/quizup/releases/bk-20260923-01/.env.runtime \
  -f /opt/quizup/beneficial-knowledge/docker/docker-compose.prod.yml \
  -f /home/quizup/releases/bk-20261012-competition-integrity/compose.release.yml \
  ps
```

`compose.frontend-rollback.yml` restores `bk-client:20261010-first-answer-flash` and `bk-admin:20261010-season-operations` when targeting only `client admin` with `up -d --no-deps --no-build --pull never`. It retains the new runtime, workers and schema. Prefer a forward backend fix after new writes. Restoring a database requires separate reconciliation of later writes; the switch-time dump contains the temporary closed ordinary-admission flag. Keep the preceding release images and directories.

The three candidate containers, isolated database, maintenance rules/process and temporary local SSH tunnel were removed. Release images, manifests and backups remain. Documentation was updated after the frozen application snapshot. No GitHub source push was requested or performed. Physical Telegram iOS/Android acceptance and production-scale load were not tested.
