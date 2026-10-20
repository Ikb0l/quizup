# Ranked eligibility, opponent variety, and fair-play review

Status: implemented and deployed on 2026-10-12; evidence is recorded in [VERIFICATION.md](VERIFICATION.md) and the [deployment record](../../VPS-DEPLOYMENT-2026-10-12.md). This plan was prepared before the implementation work.

## Scope and invariants

Implement the three agreed improvements together, with separate failure boundaries:

1. Authoritative admission checks reject explicitly banned, disabled, bot, and test accounts from ordinary ranked matchmaking.
2. Native matchmaking softly prefers a different recent opponent among candidates in the existing close-rating preference band. Repeats remain possible immediately when alternatives are absent.
3. A private admin queue presents combined suspicious patterns for human review, with evidence, ownership, notes, and an immutable decision history.

Keep the existing fixed ±30 rating policy, rating floors/ceilings, 100/150/200 matchmaking windows and their timers, qualification rules, season scoring, conduct cooldowns, and unrated rematches. Do not change rematch labels. Do not add daily caps, account-age admission gates, identity checks, accuracy gates, automatic bans, or automatic rating deductions. A review case must never create a formal season case or prevent a season from closing.

The queue records findings. Existing account-ban and rating-adjustment controls remain separate permission-gated actions. This release does not introduce a new punishment system or promise to reverse global, topic, peak, qualification, and season ledgers together. Account age is contextual evidence, never an eligibility criterion.

## Existing architecture and constraints

- `matchmaking-search.ts` owns search intent/session leases; `matchmaker.ts` builds authoritative native queries and reserves a pair atomically.
- Nakamа 3.21.1 performs matching; preserve its native matching loop and existing hard rating/category constraints. A JavaScript regular-expression test alone is insufficient proof of its query parser or scoring.
- `match-handlers.ts` owns pre-play lifecycle. `match-helpers.ts`, `mmr.ts`, storage effect receipts, and `accepted_match_results` own durable settlement and recovery.
- Explicit account flags already exist in SQL predicates, but season eligibility also includes a season opt-out. Ordinary ranked eligibility must not inherit that opt-out.
- The admin application uses React, TanStack Query, Zod contracts, centralized routes, and mirrored server/client capability lists. Server authorization is authoritative and checked on every call.
- Preserve existing changes. This workspace has no Git metadata; capture a source baseline before implementation, review changes against it, and do not attempt repository resets.

## Detailed workstreams

### A. Ranked admission

Add a single server helper backed by one batched SQL read and an additive SQL migration. Canonical checks: missing account, nonzero `disable_time`, explicit `isBot`/`is_bot`, explicit `isTestAccount`/`is_test_account`/`isQA`, or an active unexpired ban. Use existing metadata representation defensively; do not infer flags from usernames, IPs, devices, age, or ranking.

Apply it at ranked search creation, native ticket admission, matched-pair allocation, and the final boundary before the first question. Learning/practice/challenges/bots and already-started games retain their present behavior. Existing tournament admission rules remain authoritative for tournaments; do not silently reinterpret already-published tournaments.

For a ban arriving after allocation but before play, end the unstarted ordinary match without rating changes, conduct penalties, or consumed season slots. Clear only ownership that belongs to this match. Return a concise safe explanation; do not disclose private admin notes or accuse the other participant. An unavailable eligibility source is a retryable admission failure, not evidence that an account is banned. Database failure must not permit new ranked play, and must not interrupt an already-started game.

### B. Opponent variety

Record recent ordinary ranked opponents with the paired rating storage effect, using original completion timestamps and the existing effect receipt for deduplication. Maintain a bounded, private history: at most three unique opponents from the previous 30 minutes. Replayed or delayed results must not duplicate entries or move an old opponent to the front incorrectly. Include played forfeits; exclude unstarted cancellations, tournaments, practice, challenges, and bots.

Keep native hard constraints unchanged. Add only an optional SHOULD preference for nonrecent opponents within the existing 25-point close-rating band. A recent opponent remains a valid candidate at every search age. Do not trade a worse suitability band, increase the 200-point maximum, or introduce a waiting period to obtain variety. Missing history, malformed optional data, storage-read failures, and query-size limits fall back to the existing query.

Prove the preference using the pinned native server with simultaneous competing tickets, including a recent and fresh equally suitable candidate. Also prove that a repeat pairs promptly when alone, a fresh unsuitable player is not chosen, topic/global modes preserve mutual limits, and invalid client properties cannot forge the preference. If native scoring cannot express these invariants, fix the design before declaring this feature complete.

### C. Admin review and evidence

See [ADMIN.md](ADMIN.md) for the complete reviewer workflow and data contracts. Add separate fair-play tables, immutable evidence/events, idempotent operations, and a bounded asynchronous scanner of durable completed results. No detector runs in the synchronous rating-commit path.

Start with deterministic, versioned combinations of signals, rather than an opaque cheating score:

- Repeated forfeit gains against the same opponent in seven days, with a sufficiently one-sided pair outcome. Repetition alone is insufficient.
- A meaningful sample of wins whose positive rating gains are concentrated in a small set of recently created opponents, combined with one-sided outcomes.

Thresholds and sample counts must be explicit in code, tests, and evidence. Treat limited opponent availability as unknown unless measured. A small pool or a new opponent is not proof of misconduct. Do not collect new device/IP data or flag high accuracy by itself.

Evidence uses original completed-match facts and committed rating receipts, including the actual delta after floors/ceilings, not the stale rating copied at match creation. Exclude nonordinary, unplayed, failed, test/bot, and unrated results. Missing receipts are pending/unavailable, not fabricated zero gains.

Process bounded batches with durable retry/deduplication, worker heartbeat, and a bounded initial seven-day backfill. Late completions must still be processed; a simple newest-created timestamp cursor is insufficient. A bad row must not permanently block subsequent valid rows. Case creation/update must be atomic, with one active case per subject and detector family. A cleared evidence set must not reopen on a replay; new material evidence can create a linked follow-up. Never overwrite reviewer notes, ownership, or decisions while refreshing evidence.

## Ownership and implementation order

After completing this plan, start exactly three GPT-6.1 Sol agents at xhigh reasoning, as requested:

| Owner | Exclusive scope | Integration handoff |
|---|---|---|
| Agent 1 | `ranked-eligibility.ts`, migrations 168/170, admission-focused tests | Batched helper and explicit errors; parent wires lifecycle boundaries |
| Agent 2 | `opponent-preference.ts`, `mmr.ts`, preference/history tests, separate native proof script | Bounded history and optional query/property augmentation; parent wires matchmaker and settlement flag |
| Agent 3 | `fair-play.ts` (or directory), migration 169, fair-play server tests, admin fair-play `contracts.ts` only | RPC handlers, worker, contracts, SQL and integration instructions |
| Parent | Shared server wiring, client error display if needed, admin pages/API/routes/permissions, cron integration, independent review and combined verification | Complete integrated result |

Agents must read this plan and relevant source, preserve unrelated changes, and avoid shared-file edits. They should report contract details early and run focused verification. Parent reviews every changed implementation and migration, tests integration and failure behavior, and fixes issues before final delivery. Generate the schema manifest after migrations settle.

## Acceptance, rollout, and recovery

See [VERIFICATION.md](VERIFICATION.md). Run required root checks/builds, the server and admin suites, and targeted native/browser/database verification. Use isolated local services and fixtures. Production deployment was a separately authorized follow-up and is now recorded in the deployment record.

Migrations are additive and must support an application rollback without dropping evidence. Ship all runtime registrations, the scanner's scheduled caller, authorization allowlists, and health UI together. A scanner outage must not affect admission or settlement; show its stale health honestly. A history outage must not disable matchmaking. An eligibility outage blocks new ranked admissions with a retryable error.

Keep detector thresholds centralized/versioned for later calibration. Initial flags are informational and require human findings; no observation period can automatically enable sanctions. Document measured checks and remaining deployment constraints in [VERIFICATION.md](VERIFICATION.md) after implementation.

## Implementation review findings

The parent reviewed all three workstreams and integrated their shared boundaries. Review and live testing produced these corrections:

- Migration 170 handles season-start commits whose acknowledgement was lost: a trusted zero-question ranked cancellation releases the reserved slot exactly once while preserving the original start record.
- Active review evidence now includes losses and draws as counterevidence, even when the original pattern no longer meets thresholds. A changed evidence set invalidates open decision forms.
- Monitoring dates wake bounded batches for another review, preserving ownership and appending an event.
- Authentication loss synchronizes the SDK, admin store and private query cache. Request epochs prevent an old response from invalidating or populating a newer login.
- Account creation timestamps are formatted as ISO UTC in SQL. Native Nakama testing caught that PostgreSQL's default timestamp text was incompatible with its JavaScript Date parser.

Native matchmaking remains a soft candidate preference: which ticket initiates a native matching pass can still result in an otherwise valid repeat. It introduces no repeat lockout or extra search timer. Analysis over 400 ordinary ranked facts per player in seven days is deferred, with incomplete coverage shown in admin health; this is a scanner bound, not a player match limit.
