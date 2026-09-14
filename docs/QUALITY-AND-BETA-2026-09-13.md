# Question quality and beta readiness — September 13, 2026

The user authorized roadmap items 2 and 3 and up to three agents. Credential rotation is deferred at their request. This pass implements content-management fixes, audits the restored question bank, rehearses reversible content cleanup, and validates a controlled synthetic beta workload. It does not deploy changes or recruit/contact players. XP, AI activation and the Nakama upgrade remain deferred.

## Content management

The admin question API and editor now preserve complete reading passages through create, get, list, update, export and reimport. The editor and question preview show the passage; partial updates preserve it, and an explicit empty value clears it. No schema migration is needed because `passage_text` already exists.

Authoring/import validation now rejects blank prompts, duplicate visible answer options and malformed/fractional answer indices instead of silently truncating them. Case differences remain meaningful for English questions. The question cache skips structurally invalid legacy content. These checks do not establish factual correctness.

Five server regressions and three admin interaction/contract tests cover this behavior. A separate actual API/PostgreSQL check on the isolated beta stack passed create → get → edit → export → reimport and fractional-index rejection. Its temporary questions were removed.

## Question bank

See [the full content audit](question-quality-audit.md) and [the machine-readable summary](question-quality-audit-results.json). The source was a content-only export from the existing restored local database, not a fresh production export.

- Inventory: 27,520 stored questions; 26,170 active questions inspected.
- Confirmed: 25 questions with identical options, three conflicting-answer pairs, and an additional manually confirmed ambiguous conjunction question.
- Major backlog: 13,587 placeholder explanations in the baseline. A 24-question desk review is not a factual certification of the whole bank.
- The separate 1,119-question IELTS seed corpus has missing/weak explanations, incomplete reading excerpts and mixed-category import issues. It remains outside the beta content recommendation.

Cleanup was applied only to the dedicated beta copy. All affected and retained rows were locked and checked against the proposal's full exported-row fingerprints in the same transaction. Before-images remain in ignored `logs/beta-question-cleanup-before.json`.

| Result | Measured count |
| --- | ---: |
| Exact within-category duplicates soft-deactivated | 1,841 |
| Problematic questions quarantined | 32 |
| Total rows preserved | 27,520 |
| Active questions remaining | 24,297 |
| Structural errors in the post-cleanup audit | 0 |
| Lowest inventory among previously populated categories | 160 |
| Difficulty-label cases deferred for review | 72 |

The reviewed local plan and result are `logs/beta-question-cleanup-plan.json` and `logs/beta-question-cleanup-result.json`. The original broader proposal remains separate. No production questions were changed. Before any future production cleanup, generate and inspect a fresh export/proposal; do not blindly replay IDs from this local snapshot.

## Synthetic beta rehearsal

See [the detailed rehearsal record](BETA-REHEARSAL-2026-09-13.md). Stages with 16, 64 and 128 automated SDK clients passed. The final stage ran two concurrent 64-player tournaments:

- 126 tournament games plus 64 ranked games; 190 distinct durable results.
- Zero client/RPC errors; both intentional disconnects recovered the same runtime and question.
- Queue p95 was 1,096 ms and 1,061 ms for the two events. Recovery took 506/507 ms, including a deliberate 500 ms outage.
- Both event cleanups verified zero owned accounts, questions, categories and events. The original 161 archive records remained.

These are three-question BO1 games over loopback. They do not measure human waiting behavior, mobile network reliability, long tournaments or sustained production capacity. Existing browser-client handshake tests passed separately. The first attempt failed before fixture creation because WSL could not reach published ports on an internal-only Docker network; the dedicated stack now uses a bridge network and bounded connection timeouts.

The existing WSL Nakama service was found to mount a different project checkout. It was preserved. The new `beneficial-knowledge-beta` Compose project uses this checkout, dedicated credentials, ports 7360/5443 and its own database volume. All 20 pre-existing container IDs remained the same; the original WSL Nakama/PostgreSQL/Redis start times also remained unchanged. Copied Telegram/provider settings were disabled in the test database; no cron was started.

## Human beta preparation

[The beta runbook](BETA-RUNBOOK-2026-09-13.md) provides an 8–12-person pilot draft, observation sheets, proposed gates and follow-up definitions. No human cohort has run or been contacted.

The new aggregate report requires an explicit cohort, date window and database connection. It uses one read-only transaction, excludes legacy archive summaries and leaves unsupported metrics unknown. It distinguishes observed returning play from app-open/signup retention, and archived completion outcomes from all-started completion rates. The existing daily-activity dashboard tables have no writer in the reviewed runtime and are not used as beta evidence. The new SQL integration test passed on the isolated PostgreSQL instance.

## Commands and verification

```sh
npm run questions:audit -- logs/question-bank-2026-09-13.json --format json
npm run questions:audit -- logs/question-bank-2026-09-13.json --plan
npm run beta:metrics -- --help

# Reuse this workspace's retained beta environment and database volume.
docker compose --env-file logs/beta-local.env -f docker/docker-compose.beta.yml up -d --wait
npm run beta:rehearse -- --run --size 64 --events 2 --matchmaking --reconnect
docker compose --env-file logs/beta-local.env -f docker/docker-compose.beta.yml down
```

Final validation: server **344 passed / 28 opt-in skipped**, client **90 passed**, admin **49 passed**. The new PostgreSQL metrics integration also passed when explicitly enabled. Server/admin builds, server type-check, client/admin lint and whitespace checks passed. No dependency versions were changed. Source changes remain local and uncommitted; production and GitHub were not updated in this pass.

Temporary beta services were stopped after verification; their volume, dedicated environment, reports and cleanup before-images are retained locally. The next product work is to resolve editorial/difficulty cases, write and review useful explanations, and run the documented human pilot. Synthetic runs cannot supply those human outcomes.
