# Progression implementation — September 14, 2026

**Deployment update:** This work is now live in the September 14 standalone release. See [production verification and recovery](VPS-DEPLOYMENT-2026-09-14.md); local-only statements below describe the earlier implementation checkpoint.

The standalone application now has server-owned XP, overall and topic levels, 30 achievement tiers, earned titles, milestone frames/covers, and profile showcases. This implements the feature specified in [PLAN.md](plans/progression/PLAN.md), using the shared [API contract](plans/progression/CONTRACT.md). Three agents handled accounting, player UI, and administration; root integrated the runtime and verified the complete flow.

The user explicitly deferred the existing question bank. This work did not audit, repair, delete, or rebuild its content. Earlier question-quality changes already present in the workspace were preserved. Progression assigns identities lazily to questions selected for a game. Synthetic verification used separate schemas/databases and owned fixtures on the dedicated beta stack.

## What is implemented

- **Accounting:** versioned rules/catalogues; fixed overall/topic curves; question freshness shared across modes/topics; daily and secondary caps; authoritative participation and termination rules; human-opponent limits; milestone and achievement grants. Caps do not erase valid learning evidence.
- **Durability:** archive and immutable completion facts are captured together before independent rating side effects. Per-player ordering, transactional ledgers, idempotency, outboxes, bounded retries and audited terminal resolution prevent repeated awards. A provisional archive states when rating persistence is still pending.
- **Tournaments:** logical best-of game identities, frozen event eligibility, checked-in human qualification, and separate completion achievements. A saved game report travels with the source; an independent runner can finish bracket reporting after a crash. Ordinal guards prevent a retry from counting another series game. Final achievement capture waits for known game accounting to finish. Corrections recheck dependent tournament achievements.
- **Player experience:** progression journey, level/milestone details, grouped achievement collection, reward collection, title/frame/cover/showcase editor, owner/public profiles, topic tracks, result and history receipts, notifications, settings and private JSON export. EN/UZ copy, mobile layouts, keyboard dialogs, reduced motion, maximum levels and honest pending/error states are covered.
- **Client synchronization:** account-bound state, revision checks, bounded receipt polling, stale-edit recovery, reconnect refresh and public-cache invalidation after privacy/friend/block changes. Opening XP details interrupts result auto-queue. Recreated topics use UUID identity rather than inheriting an archived topic's XP.
- **Administration:** capabilities, overview and queue, player inspection, versioned drafts, preview/publication, rollout controls, corrections, retries, paged integrity diagnostics and audit records. See [the administrator guide](PROGRESSION-ADMIN.md).
- **Privacy:** blocked/banned checks, separate owner/public projections, verified reward ownership, preference editing before the first match, and account-deletion cascades through personal progression and support-response data.

The feature introduces no coin economy, purchasable XP, rating changes, question-bank repair, or retrospective XP invented from old match history.

## Verification evidence

All evidence below is local, using Nakama **3.21.1** and PostgreSQL **15**. The dedicated stack is API **7360** / PostgreSQL **5443**. The existing **7350/5433** stack belongs to another checkout and was not restarted or changed.

| Check | Result |
| --- | --- |
| Player build/lint and default tests | Passed; 110 tests |
| Player browser scenarios | 13 passed, using actual components with RPC fixtures |
| Admin build/lint and default tests | Passed; 56 tests |
| Full server suite | 373 passed; 30 opt-in skips; `logs/progression-server-final.log` |
| Real PostgreSQL accounting/admin tests | 26 passed; no skips; `logs/progression-postgres-final.log` |
| Empty installation | All migrations 001–064 applied after a fresh Nakama core schema |
| Repeat installation | Progression migrations 060–064 reapplied successfully; defaults remained off |
| Real SDK end-to-end | Nine checkpoints passed; `logs/xpqa_cc0784c7.json` |
| Real SDK load and reconnect | 16 clients, 23 games, 46 terminal player award records; all passed |
| Independent recovery service | Dedicated beta container healthy; persisted heartbeat confirmed |
| Compose configuration | Dev/WSL/beta passed; production syntax passed using placeholders for deployment-only values |

The SDK journey exercised seven-question practice, duplicate content across different topic/question IDs, replayed answers, receipt ownership, the private maintenance boundary, inbox deduplication, profile/privacy/export, paused accounting, Nakama restart, persisted selections, equipping an earned title, and a real human-versus-human ranked game. Practice granted **98 overall / 63 topic XP**, its duplicate granted zero, delayed practice granted **73**, and the ranked winner/engaged loser received **103/42** overall XP. Every resulting account matched its ledger.

The load report is `logs/tournament-load-8f7bd1-report.json`. It recorded **zero account mismatches, zero topic receipt mismatches, zero invalid logical tournament keys**, and a successful reconnect to the same active question/runtime. Capture-to-application processing was **271.865 ms p95** for its 46 game sources. All load-owned accounts, event and content fixtures were removed. This is a small synthetic load result, not a claim about production capacity or real-player retention.

PostgreSQL tests cover golden examples, independent-connection concurrency, injected transactional failure, caps and partial question grants, stale/idempotent profile writes, corrections and dependent achievement revocation, poisoned-source resolution, bans, immutable publication, enrollment, deletion and all 30 tiers. A 1,000-question fixture applied in approximately **0.64–0.73 seconds** on this isolated machine. Larger games therefore use the independent award runner instead of the immediate match-loop path.

Browser tests cover 320–1280 px widths, EN/UZ, maximum levels, keyboard/focus, deep links/back, failed and stale saves, privacy revocation, exports, pending recovery and the real results controls. Original progression SVG assets total about **2 KB gzip**; the lazy progression route is about **5.5 KB gzip**. The client main bundle still has Vite's advisory warning above 500 KB.

## Running the checks

From the repository root:

```sh
npm run test:progression
npm run progression:smoke
npm run progression:admin-smoke
npm run progression:migrations
```

The three local smoke/migration commands require the dedicated beta stack and ignored `logs/beta-local.env`. They validate fixed loopback ports/stack identity, never print credentials, and do not target production. The match smoke temporarily enables progression and restores the previous flags afterward; its owned fixtures and report remain available for inspection. The migration rehearsal drops its disposable database. Real PostgreSQL tests are explicitly enabled with `PROGRESSION_TEST_DATABASE_URL` for the dedicated beta database and clean their private schema/rolled-back fixtures.

`server/scripts/load-tournament-local.cjs` also checks progression ledger/receipt integrity when capture/application and the full test cohort are enabled. Its ordinary fixture cleanup is retained.

## Deployment and remaining release work

Migrations **060–064** are additive. Their initial capture/application/UI/notification flags are all **off**. Install the migrations and compatible server/client/admin build together, then run the `progression-cron` service from the relevant compose file. It uses the runtime HTTP key for `_cron_progression_reconcile`, runs independently of tournament/AI maintenance, and publishes a durable heartbeat consumed by diagnostics.

Admin publication controls activation. First capture activation pins the epoch start date; enrolled accounts remain enrolled if the percentage later decreases. A separate beta compose profile starts only the new runner. The local rehearsal restores the original off flags after testing.

For operational rollback, hide progression UI/mute notices, pause application, retain committed sources, and deploy a compatible fix. Keep the capture/report recovery path. Do not roll back to a pre-progression binary that lacks capture or runs the retired achievement cleanup; do not drop accounting tables to roll back a UI issue.

**Production deployment/activation, a real Telegram/device pilot, and the planned 24–72-hour cohort observation have not been performed.** These are release activities beyond the completed local implementation and synthetic verification. Existing database rebuilding/content replacement remains deferred as requested. No production rollout or GitHub push is claimed by this record.
