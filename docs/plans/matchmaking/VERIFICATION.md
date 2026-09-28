# Competition implementation and local verification

Recorded 2026-09-28. Feature implementation is complete for plan packages 1–8. The larger capacity gate and production activation are outstanding. The two implementation agents finished; integration and final verification were completed by the parent agent alone. No VPS deployment, GitHub push, rating reset or live Telegram message was performed.

## Implemented behavior

- **Match ownership:** one server-owned search per account, session/generation checks, atomic two-player allocation, bounded ticket cleanup, lease renewal and recovery from lost acknowledgements. Cancelling an already allocated search returns its game instead of falsely reporting idle. Time-zone filtering, automatic topic broadening and automatic bot substitution are removed; bot play is an explicit unrated option.
- **Fair matching:** server timestamps widen both players' allowed windows from 100 to 150 to 200. Their actual shared topic and both limits must agree. Topic-rated searches use topic skill; global searches also protect against large established-topic gaps. The allocator rechecks current ratings, content and frozen policy revisions. Native queries were adapted to the actual Nakama 3.21.1 parser; boolean query grouping from newer examples was not supported.
- **Rating controls:** learning, topic-only and global-plus-topic policies, including inheritance and admin controls. Existing categories keep explicit global policy; newly created topics default to learning. Match rules are frozen at admission. Fixed +30/-30/draw 0 remains; Glicko was not activated. Repeated abandonment has separate queue cooldowns, while legacy accepted results retain their old settlement rules. New competition-point prizes do not increase skill MMR.
- **Overtime:** regulation followed by tied blocks of 3, 5 and 7 unique questions, symmetric streak resets, final-question/overtime presentation and reconnect metadata. Only asked questions enter durable results and progression facts. An unresolved ordinary match draws; a tournament tie waits for an explicit bounded replay or admin resolution instead of silently advancing a seed. Existing frozen events preserve their prior rules.
- **Qualification:** explicit global/topic source, rating-range or top-N entry, committed database snapshots, eligibility history, deterministic ranks, check-in and ordered reserves. The 100-player format uses a 128-slot bracket with 28 byes. Inbox/outbox notices follow committed state and protect against duplicate uncertain Telegram sends. New qualifying history requires engaged completed human games; old history is not fabricated.
- **Operations:** additive migration 102, a fresh-read competition-admission gate, migration checksums and a compatible drain/rollback procedure. Database pools are bounded at 64 open / 16 idle connections in local and production YAML. Effective deployment overrides still need checking at release.

## Executed checks

Logs are retained in `logs/competition-verification/`; native reports are in `logs/`.

| Check | Result |
| --- | --- |
| Server build and default suite | Build passed; 592 passed, 0 failed, 55 opt-in tests/groups skipped |
| Relevant PostgreSQL tournament integration suite | 51 passed, 0 skipped, including qualification, concurrency, result acceptance and frozen events |
| Client build, lint and unit suite | Passed; 223 tests |
| Admin build, lint and full suite | Passed; 113 tests across 25 files |
| Capacity harness regressions | 9 passed |
| Final mobile search/topic-picker browser suite | 8 passed, including small English/Uzbek layouts, explicit scope filtering and bot choice |
| Native Nakama 3.21.1 matching | 12 scenarios passed: global/topic gaps, provisional players, learning, mutual windows, topic overlap, crossed topics and exact boundary |
| Native full overtime game | 22 questions; regulation + 3/5/7; draw; two zero-change rating receipts; durable completion; unused reserve array absent |
| Schema and backup restore | Migration 102 installed; all 101 migration files verified; repeat migrator applied 0. Full isolated dump restored into a fresh UTF8/C database, with 5,276 emoji rows and the same 101 verified migration receipts |

The default suite's skipped external-service checks are not counted as passes. The opt-in tournament SQL suite above was run separately against PostgreSQL 16. Browser tests used installed Chromium explicitly; an initial runner attempted an unavailable browser revision and was corrected without changing application code. The restore target explicitly matches UTF8 encoding: the cluster's SQL_ASCII default is unsuitable for existing emoji constraints.

Native proof scripts are `server/scripts/matchmaking-proof-local.cjs` and `server/scripts/overtime-proof-local.cjs`. They are pinned to disposable local endpoints/databases. They are not production migration or load commands.

## Measured load results

Environment: Linux/WSL, 10 logical CPUs exposed from an i5-14600KF, 11,961 MiB RAM, local PostgreSQL 16 and native Nakama 3.21.1. Client generators, database and server share the machine. Matchmaker interval was 3 seconds. These synthetic scenarios used three regulation questions, reserved overtime content and held answers with 200-second question deadlines; they are functional load checks, not a production capacity guarantee. Progression capture/apply was disabled in this capacity fixture; XP application throughput was not measured here.

| Scenario | Measured outcome |
| --- | --- |
| 512 players, ordinary matchmaking | 256 concurrent games, complete settlement, zero errors; queue p95 4.818 s; peak server RSS 1,646 MiB |
| 512 players, 20 eight-player tournaments plus matchmaking | 256 concurrent games held for 26 s; all 316 games completed; 20 champions, 160 placements and 160 correctly valued competition-point grants; zero errors/disconnects/duplicate allocations; queue p95 3.251 s; peak server RSS 1,987 MiB |
| 5,000 players, 20 128-player tournaments | 5,000 connections reached; 512 fully joined tournament games observed before the configured 4,500 MiB RSS guard stopped the test at 4,551 MiB. The 2,500-game target was not reached or validated |

The completed 20-event run drained all 512 sessions after teardown, with no missing reward receipts. Its report is `logs/competition-capacity-20-events.json`. The audit was updated to read competition-point grants from their own ledger; expecting legacy MMR reward-claim rows incorrectly marked an earlier otherwise completed run failed. That earlier report is retained rather than overwritten as a pass.

The first medium test exposed database connection exhaustion while two runtimes shared PostgreSQL's 100-connection budget. Bounding the pools resolved it, and the repeated medium test passed. The first large generator exhausted this environment's 4,096 ephemeral ports per source address. A test-process-only loopback source-address split then reached all 5,000 connections; no global network setting was changed.

During the large run, 5,000 connected sessions before game creation used approximately 889 MiB RSS. Memory increased sharply as match runtimes were created. A separate diagnostic heap capture at 256 games retained about 771 MiB after GC; about 549 MiB was attributed cumulatively to match-runtime creation, mostly Goja JavaScript objects/functions. After the aborted games drained, a GC heap capture retained about 169 MiB. This supports per-match runtime allocation and GC headroom as a material memory cost; it does not establish a leak or a CPU capacity ceiling. RSS also includes memory not immediately returned to the OS.

## Remaining gates

1. Re-establish the intended 2,500 concurrent-game baseline under a reviewed memory budget and representative content, answer cadence and enabled progression; only then attempt 10,000 sessions / 5,000 games. Do not infer these capacities from socket count or the earlier application's measurements. Sparse-topic fairness, opportunity latency, sustained CPU, recovery backlog and packet budgets still need representative production-shaped measurement.
2. Follow [RELEASE.md](RELEASE.md) for the actual application's backup, admission drain, coordinated client/server release, effective configuration and compatible rollback. The admission flag does not stop existing tournament starts, practice or friend games. New-format accepted results require the compatible recovery code even during rollback.
3. Publish qualification rules with enough lead time for the new engagement history to accumulate. Default qualification uses 20 games, five tracked distinct opponents and activity within 14 days; selecting top 100 does not invent 100 eligible students. Cross-topic global ratings still depend on sufficiently connected player populations.

Build fingerprints are recorded in [release-manifest.json](release-manifest.json). This workspace snapshot has no `.git` metadata, so no commit SHA or GitHub synchronization is asserted.
