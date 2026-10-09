# Season backend and data contract

Implementation design for the [season plan](PLAN.md). Names below are proposed interfaces and schema additions, not existing APIs. Preserve PostgreSQL 15, Nakama 3.21.1, immutable deployed migrations, and the current rating/progression contracts.

## Authority and boundaries

PostgreSQL owns seasonal rules, admissions, accepted facts, balances, outcomes, grants and work queues. Clients request actions and render returned state. They cannot submit a rating, qualification count, reward status, season assignment, or trusted timestamp.

Nakama ordinary ratings remain in the existing `player_data` storage records with atomic paired `effect_receipts`. Keep `applyStorageEffects` and its compare-and-swap retry behavior. Do not pretend a Nakama storage write and an unrelated SQL mutation are a single transaction. Use accepted-completion capture and durable processing to bridge those domains.

Introduce a `SeasonContext` on match state separate from `MatchRatingPolicy.seasonId`. The latter currently identifies the legacy qualification cohort and is validated as `legacy-v1`; preserve it for legacy results and existing tournaments. New season qualification uses its own tables, never the single `qualification` object inside a rating record. This avoids a delayed old result overwriting a newer season's counters.

Proposed frozen context: `{schemaVersion:1, seasonId, admissionId, rulesRevision, rulesHash, scope, topicId, admittedAtMs, completionDeadlineMs}`. A match can have one main season context or an explicit null with an exclusion reason. A stored absence on a pre-feature match must stay absent on recovery.

## Records and constraints

Extend `seasons` with a schema version and explicit lifecycle; leave legacy rows readable and labelled as legacy. Preserve their old flags for compatibility, but never use `rewards_distributed` to infer version-two grants. Map or archive old fields deliberately rather than rerunning the legacy finalizer.

| Record | Minimum purpose and constraints |
| --- | --- |
| `seasons` v2 | Stable UUID, number, main competition slot, lifecycle, published revision, scheduled/actual times, optional predecessor, presentation revision; one admitting season per slot |
| `season_rule_revisions` | Draft revision, immutable published JSON, canonical hash, publisher/time, supported formula version, localized descriptions, pinned topic/rank/reward definitions |
| `season_seed_snapshots` | `(season_id,user_id)` key, chosen source scope, source rating, transformed seed, source snapshot time; never changed by a later result |
| `season_entries` | `(season_id,user_id)` key, seed/current/earned peak rating, played/rated/qualifying counters, qualification time, eligibility/review status, revision |
| `season_match_admissions` | Unique `(season_id,match_id)`; participant IDs, admission ordinal, frozen context, reserved pair/day slot, terminal status and reason |
| `season_result_sources` | Unique `(season_id,match_id)`; immutable accepted facts/hash and original completion time; pending/applied/ineligible/review state, retry information |
| `season_rating_ledger` | Unique source and participant effect; before/after/delta, qualification changes and rule revision; append-only correction references |
| `season_opponents` | Unique season/user/opponent relation with legitimate encounter counts and dates; exact counts, not the legacy 64-opponent truncation |
| `season_pair_days` | Unordered pair and UTC day, bounded encounter ordinal; deterministic reservations and status |
| `season_board_snapshots` and rows | Shared short-lived immutable board version, eligible population, score/place and pagination ordering; no embedded private profile payloads |
| `season_finalizations` and outcomes | Immutable result revision, cutoff, evidence watermark/count/hash, final ranks/peaks/stats, moderation decisions, published-at timestamp |
| `season_reward_entitlements` | Unique `(season_id,user_id,reward_instance_id)`; earned rule family, originating outcome revision, pending/granted/revoked state and receipt |
| Permanent cosmetic grants | A seasonal origin keyed by entitlement ID, independent of XP epoch; merged into existing collection/equip ownership checks |
| `season_jobs`, mutations and audit | Bounded durable jobs, owner/generation/lease expiry, checkpoints, immutable operation identities, actor/reason/before/after |
| `season_delivery_outbox` | Unique event/recipient/channel key, durable inbox delivery and separately tracked optional push status |

Index pending work by status/due time, entries by season/eligibility/rating/user, opponents by season/user, admissions by season/terminal state, and results by season/admission ordinal. Final outcomes get their own stable rank and owner indexes. Avoid re-sorting the full match history on each page request.

Database constraints reject invalid date intervals, unsupported rule versions, duplicate season numbers, self-opponents, negative counters, inconsistent deltas and competing publications. A publication/activation transaction locks the competition-slot row so overlapping schedules and simultaneous starts cannot both succeed. Revalidate overlap at activation; a delayed predecessor can change readiness.

Use `nk.sqlQuery` with a single transactional database function for related seasonal writes. Never open `BEGIN` in one pooled Nakama SQL call and commit in another. Cast large returned JSONB documents to `text` and use the existing parser so the saved-challenge byte-array decoding regression is not reintroduced.

## Published rule contract

Rules include scope and topic identities/revisions, eligible mode, seed policy, base/range/carry fraction, score formula and magnitude, rank thresholds/art identifiers, engagement thresholds, qualification requirements, pair/day cap, dates and maximum admitted-match duration, tie policy, reward families, minimum competition size, review policy, cancellation policy, and notification schedule.

Dates are integer UTC milliseconds in DTOs; localized times are presentation. Rule arithmetic uses integers, including carry fractions in basis points. Player rules text and admin simulations come from the same typed contract. Do not maintain a separately handwritten scoring explanation that can drift from execution.

Default formula `season_fixed_delta_v1` is symmetric win/loss magnitude with zero for a draw and fixed clamps. An admin may choose a supported magnitude in the draft, but cannot upload a formula or change global MMR from this editor. Algorithm changes require deployed support and a new published season. Capture tier boundaries and topic rating impact so later global configuration edits cannot reinterpret already admitted matches.

Publishing freezes competitive and promised reward content. A bounded presentation revision may fix a typo or replace a broken image with the same promised item. A scheduled season with zero admissions can be explicitly rescheduled: append a published revision and notice, then revalidate predecessor/successor conflicts. Active deadlines and competitive rules cannot change in v1. Eligibility, formula, qualification, rank thresholds, reward requirements and reward identity otherwise require a new season, not an override hidden in an ordinary save.

## Activation and seeding

1. Validate the published revision, predecessor settlement, worker health, supported schemas, eligible content readiness, rank definitions, reward assets and absence of an active coordinated ranked reset. Refuse activation after the published lateness tolerance (pilot 15 minutes); require a recorded pre-admission reschedule instead.
2. Lock the competition slot and season row. Recheck time and status after obtaining locks.
3. Capture a consistent SQL snapshot of existing authoritative ratings in the chosen scope. Store seeds for known accounts, excluding explicitly identified QA/ineligible accounts. An existing account without a rating receives the published base; malformed ratings block activation for investigation rather than being silently replaced.
4. Apply the published carry/soft formula to seasonal seeds only. Record the snapshot boundary. Expose `active` only after the snapshot and activation state commit.
5. Accounts first visible after the snapshot use the published base when first admitted, including registrations whose transactions committed after its visibility boundary. Use recorded snapshot membership, not a client timestamp or a current-rating lookup. Late enrollment never imports a post-start tournament bonus or arbitrary current rating. Reinstating a previously excluded account is an explicit reviewed operation with a recorded base/seed decision.

Activation uses a bounded transaction over compact scalar seed data. Rehearsal must prove its cost at the intended account count; a timeout rolls back the entire activation and produces a visible delayed-start state. Do not batch seeds from changing live ratings across different moments and label them a single snapshot. If the measured population exceeds the bounded approach, add a consistent snapshot/checkpoint design before increasing the supported activation size.

The snapshot intentionally excludes ordinary rating changes committed after its boundary, including pre-season games finishing afterward. Explain the published seed boundary. No global rating is changed, no existing match is stopped, and no retroactive seasonal score is inferred from an unassigned match.

## Admission and encounter limits

Admission happens after both real players and the selected topic/mode are known, before the first question. In one database function: lock/read the active season, lock the participant entries in stable user-ID order, sample database time after locks, validate `[actualStartsAt, endsAt)`, validate scope/content/mode/account eligibility, initialize entries from seeds, reserve the unordered pair/day slot, and insert the immutable admission. Use the same participant lock order for admission and application; create-or-lock entry rows without exposing partially initialized balances.

Allocate a database sequence value only after taking participant locks for deterministic admission order. This prevents a later admission for the same player becoming visible ahead of an earlier uncommitted admission. The sequence is ordering evidence, not a player-visible rank. A retry with the same match ID and same facts returns the existing context. Different facts for the same ID produce a conflict for investigation.

Each in-cap admission reserves one pair/day slot. Record the authoritative first-question start before play becomes available. A reservation cancelled before that start is released only through a serialized terminal transition. Once started, the match consumes its allowance even if a forfeit, server fault or later review yields no credit; this cap measures starts, not only wins or successful completions. Never renumber an encounter whose rated/unrated status was already shown to players. Concurrent admissions use a uniqueness constraint and lock, not a read-then-increment race. A released reservation can make a future slot available; it cannot retroactively promote an already announced unrated match.

Beyond the published cap, the match remains playable under ordinary rules but is season-unrated for both participants and supplies no qualification credit. Show this before play and retain the reason in the result. Do not silently transform a requested ranked match into practice.

A genuine season-service admission failure is distinct from normal exclusion: return a recoverable unavailable response for season-ranked entry. Other modes remain available. Existing admitted games continue. A cached client countdown or stale admin flag cannot bypass this server check.

## Match completion and scoring

Extend accepted completion capture so the immutable ordinary completion snapshot and seasonal source are inserted in one SQL transaction, with source identity and hash checks. Include only admitted/played questions and trusted answer facts; never capture unused overtime questions as completed work.

The normal match completion path must persist the seasonal source, but it need not wait for the season worker to update the visible leaderboard. The result can truthfully say seasonal progress is pending. If ordinary paired rating effects are required for this result, seasonal application waits for their committed receipts and matching frozen outcome; cancellation or conflict routes to the appropriate terminal/review state.

| Accepted result | Seasonal rating | Qualification and rewards |
| --- | --- | --- |
| Natural completion, in cap | Apply win/loss/draw once | Qualification only when the frozen engagement rule is satisfied |
| Legitimate forfeit/surrender after play, in cap | Preserve the authoritative winner/loss under the published conduct policy | No natural-completion qualification credit; flag suspicious repeated patterns |
| No-show, cancelled match, server-fault suppression, invalid content | No seasonal rating change | No credit; retain terminal reason |
| Pair cap exceeded | No seasonal rating change to either player | No qualifying game/opponent credit |
| Practice, bot, saved/live friend challenge, tournament in pilot | No seasonal context | Existing non-season XP/rating policies continue |
| Result accepted within the frozen match deadline but processed late | Apply to the admitted season | Count normally after recovery; never use processing time as play time |
| Conflicting receipt, unresolved conduct review, completion accepted after allowed deadline | Pending review or explicit terminal exclusion | Finalization waits for a recorded resolution |

Apply both players in one SQL transaction, locking participant rows in stable user-ID order. Verify source status/hash, rule version, prior unresolved admissions, and lease generation; append ledger effects, update counters/opponent relations, mark the source applied, and enqueue refresh/notification events together.

For clamps, peaks and replay to agree, process each participant's admissions in order. A later shared result waits until earlier admissions for either participant have an explicit terminal outcome. A failed game can delay a chain of dependent results; unrelated results continue. Surface the oldest blocker and dependency count, and measure this behavior under load. Watchdogs resolve abandoned admissions through evidence-based cancellation/review; elapsed worker time alone is not permission to invent a loss.

Compute seasonal deltas from the seasonal balance and accepted outcome. Do not copy `newMmr` from an ordinary rating receipt into the seasonal row. Receipts verify the outcome; each domain retains its own before/after values. The sum of ledger effects with the seed, in the documented order and clamp rules, must reproduce every balance and earned peak.

## Fair play and corrections

Keep server answer validation, existing conduct suppression and account restrictions. Add season evidence for repeated pairs, unusually concentrated opponents, arranged forfeits and explicit test accounts. A shared IP/device is a signal only, never sufficient automatic disqualification.

A review hold preserves the player's data and shows a bounded public status without disclosing detection evidence. Review, release, disqualification and correction require separate capabilities, a reason, evidence references and an immutable audit. A season-specific disqualification is not automatically a global account ban.

Corrections append decisions and recompute affected seasonal projections in admission order from immutable seeds/facts; never edit an old ledger receipt to hide what happened. Revoking an invalid source may require rebuilding later balances and peaks because of clamps. Do not automatically reverse unrelated ordinary MMR; use its existing correction workflow when separately justified.

After finalization, create a new outcome revision with a public correction notice and a diff. Pause affected delivery, retain both result versions, grant newly owed items, and revoke only invalid seasonal grants. Use the same entitlement identity if a player is re-entitled to the same item; a corrected outcome revision must not create a second grant. Preserve unrelated progression-origin ownership.

## Closing and finalization

At `endsAt`, the authoritative time predicate closes admissions even if maintenance has not run. The scheduler transitions the display state to settling and sweeps all registered admissions. The finite completion deadline is frozen per admitted match and bounded by the published season settlement window.

The existing overtime schedule in `match-overtime.ts` already has finite blocks of 3, 5 and 7 extra questions. Derive the duration bound from the admitted regulation count, these supported extras, frozen reading/answer/reveal timers, introduction time and bounded reconnect allowances. Preserve those gameplay rules; do not invent an arbitrary short season timeout that truncates legitimate matches. Any other unbounded wait must be resolved before that format can be admitted.

Treat accepted-in-time but unprocessed results differently from matches genuinely running beyond their deadline. Processing outages do not erase results. An unrecoverable admission needs an explicit audited terminal decision. A known pending source or integrity hold prevents finalization; reward jobs do not start from provisional places.

Finalization takes an exclusive season-row lock that conflicts with the shared lock used by seasonal source capture/application. Recheck no unresolved admissions, sources or reviews after taking the lock. Seal an evidence watermark and outcome revision. No normal writer can add competitive effects to a sealed revision. Late valid evidence enters a correction workflow rather than mutating the archive silently.

Filter eligibility before ranking. Use `RANK()` by seasonal rating descending for shared places; order equal-place rows by user ID only for stable pagination. The same policy drives self-position, live display, final results and rank-band awards. Unqualified participants retain private progress without an official place. Store final rating, earned peak, counters, eligibility reason, reward basis and rule hash so history never depends on current configuration. Apply the published minimum qualified-player field to placement entitlements (pilot 10); participation and earned-tier entitlements remain independent of this threshold.

Create an immutable list of entitlements from the sealed outcome. Large outcome/grant preparation can use bounded jobs over the sealed input; expose finalized/published only when the complete outcome is available. Published finalization and award delivery are separate states. Cancellation grants nothing competitive unless an explicit cancellation-reward rule was published; any discretionary compensation is a separately audited grant.

## Permanent inventory and notifications

Existing `progression_entitlement_grants` require an XP epoch and progression source; existing catalogue validation also constrains reward definitions. Seasonal rewards therefore need an explicit extension, not a fabricated match-XP source or a write to a boolean claim flag.

Add versioned seasonal cosmetic definitions and a permanent grant origin. Merge them with progression-origin rewards in list, ownership, equip, public profile, export, rendering and revocation checks. Namespace instance IDs by season and immutable definition. Preserve all existing title/frame/cover instance IDs. A seasonal badge can be a season outcome/showcase record; do not add an unsupported cosmetic kind to old clients without a versioned renderer.

The grant transaction checks the unique entitlement, records ownership and a receipt, marks delivery, and writes the inbox outbox atomically. It does not equip the item automatically. The seasonal grant cannot be deleted by an XP epoch change, season archive, UI flag, or routine retention cleanup. If a justified correction removes the last valid origin for an equipped item, restore a supported fallback and record the selection change; preserve the item when another valid ownership origin remains.

Retry grants in bounded batches. A timeout after commit must be resolved by reading the existing receipt. A user opening two devices cannot claim twice; there is no manual claim RPC in the pilot. The UI supports receipt acknowledgement separately from ownership.

In-app notifications have unique source identities and durable delivery. Optional Telegram push follows the established preference/outbox pattern, including uncertain delivery status; it cannot be promised exactly once when the provider offers no idempotency key. No notification campaign is sent during tests or planning. Missed push never means missed ownership.

## Queries and client contracts

Use additive version-two endpoints, typed DTOs shared with player/admin validators, bounded lists and server time. Proposed surface:

| Endpoint | Purpose |
| --- | --- |
| `get_season_overview_v2` | Current/requested season, lifecycle, published rules summary, actual server time, own eligibility/goals, read revision and notices |
| `get_season_rules_v2` | Complete public frozen rules and translated explanations |
| `list_season_standings_v2` | Top or near-self page from a named board snapshot; score, shared place, own row, snapshot expiry and safe identities |
| `list_my_season_results_v2` | Owner outcome history with cursor |
| `get_season_outcome_v2` | Current published result revision and correction notice; public or private fields according to caller |
| `list_season_rewards_v2` | Real definitions/previews and owner pending/granted/equipped states |
| `ack_season_receipt_v2` | Idempotent acknowledgement of an owner receipt; no grant side effect |
| `admin_list/get/save/validate/preview/publish_season_v2` | Draft and publication workflow with capabilities and revision checks |
| `admin_season_operation_v2` | Allowlisted pause/resume/cancel/amend/reconcile actions; operation ID, revision, reason and audit |
| `admin_list/get/review_season_case_v2` | Private support evidence and recorded decisions |
| `admin_get_season_job_v2` | Durable job progress, blockers, lease/retry status and bounded diagnostics |

Every admin mutation uses a stable operation ID plus request hash and expected revision. A same-ID same-body retry returns its prior result; same ID with different content is a conflict. Authorization is enforced server-side even if the UI hides the action. Reject unknown fields/enums rather than accepting unsupported configuration silently.

Overview includes `serverNowMs`, `seasonId`, `rulesRevision`, `presentationRevision`, `state`, `admissionsPaused`, `scheduledStartsAtMs`, `actualStartsAtMs`, `endsAtMs`, `settlesByMs`, `qualification`, `ownStanding`, `nextGoal`, `delivery`, and `capabilities`. Do not encode errors as zero rating, an empty successful leaderboard or a nonexistent season.

Serve live boards through shared compact immutable snapshots generated on demand, at most once per 15 seconds while viewed. Cursors expire 120 seconds after their snapshot was created, rather than extending its life on each read. Retain all unexpired versions; at this cadence the bound is nine versions including a boundary overlap. A board snapshot records its evidence revision and eligibility count; materialize only ranking fields in SQL, then resolve current safe display identity for requested rows. Enforce query/size budgets before publication. Final boards read permanent outcome rows directly.

Default page size 30, maximum 100; near-self returns a bounded neighborhood. Expired cursors return a structured refresh-required response; the UI keeps its current list until replacement is ready. Never mix two snapshot versions into one appended list. A refresh request may reveal newer data, but does not reorder rows repeatedly while the user reads.

Own place and near-self positions use the same named board snapshot. Overview includes its snapshot ID and freshness; if a newer personal rating is already applied, label the place as awaiting board refresh instead of presenting values from different revisions as one current standing.

Private outcomes, eligibility evidence and reward receipts require ownership. Public DTOs expose only permitted identity/ranking fields. Respect blocking, account deletion and existing profile preferences; redact identity while retaining competition integrity where appropriate. Account deletion and exports must include the new records, with personal data removed and non-identifying audit facts retained under the project's data policy. Do not invent a new retention promise.

## Operations and compatibility

Add season maintenance to the established authenticated worker pattern with separate admission/application/grant/delivery/UI switches. Once admitted, result capture remains enabled during an application pause so facts cannot be lost. A capture emergency disables new seasonal admissions first. Existing general gameplay and XP workers keep their own controls.

Jobs use lease owner, generation and expiry checks on every commit. Claim a bounded batch with `SKIP LOCKED`; consistent row-lock ordering prevents avoidable deadlocks. A stale worker cannot commit after another owner acquires the job. Backoff, maximum-attempt review states, heartbeat age and oldest pending work appear in admin.

Provisional targets to measure in rehearsal: worker run budget 2 seconds with at most 50 small effects; no work in every gameplay tick; read payload normally below 50 KB and capped at 100 KB; cached season reads p95 below 300 ms and admission overhead p95 below 100 ms on the intended test environment. These are launch targets, not measured capacity claims. Seed/snapshot/finalization costs need explicit database-time and disk-growth measurements at the proposed population.

Bound retained live snapshots, paginate audit/reward history, run cleanup in small batches, and avoid per-player profile queries. Keep a durable canonical history; derived boards may be rebuilt. Healthy status requires reconciliation, not just a running container: compare admissions, source counts, paired ledger effects, outcomes and grants.

Legacy season rows are never advertised as new complete competitions. Old RPCs remain truthful and safe; if their UI cannot represent the new contract, return unavailable/update-needed rather than mislabel season rating as ordinary MMR. Legacy match completion and `legacy-v1` tournament qualification remain valid. New client screens use explicit season IDs and reject obsolete responses after logout, route changes or season rollover.

Existing tournament snapshots remain immutable. An optional final-season qualification source must reference a finalized outcome revision, apply eligibility before selecting entrants, and record reserves/check-in independently. Do not import new season stats into the old single-cohort field. Automatic selection across tied capacity boundaries is unavailable until a published tie/playoff rule is implemented and tested; the pilot can link to ordinary open tournaments without promising automatic qualification.

Coordinated destructive ranked resets must detect an admitting/settling season and reject the operation until an explicit compatible resolution is chosen. Activation and reset initiation must acquire a common guard in a consistent order so concurrent checks cannot both pass. A season rollover never calls `admin_start_ranked_reset`. Rollback after new seasonal writes requires a runtime that continues capturing/reconciling those sources; an old runtime which ignores them is not a valid operational rollback.

## Implementation map

- Extend `server/src/features/seasons.ts` into a thin RPC boundary over a focused `server/src/main/seasons/` domain: contracts, rules, lifecycle, admissions, accounting, queries, rewards, moderation and jobs.
- Add shared season DTOs/rule validators in `server/src/shared/` using existing import/build conventions; keep database and permission helpers server-only.
- Integrate frozen context at ranked match admission; integrate durable source capture in `match-completion.ts` and minimal pending-result metadata in match results. Preserve answer/reveal timing and immutable match history.
- Extend collection ownership and profile DTOs in the progression/identity domain; preserve epoch-scoped XP accounting and old selection IDs.
- Register additive RPCs and capabilities in `server/src/main.ts` and the existing admin registry. Extend the authenticated maintenance worker rather than adding an unbounded in-process timer.
- Add admin schemas/hooks under `admin/src/domains/seasons`; split the current page into editor, preview, operations, participant support and result views.
- Extend `client/src/stores/seasonStore.ts`, `SeasonScreen.tsx`, season routes/translations and scoped styles; use existing collection/profile/navigation primitives.

All SQL/function signatures and DTOs are finalized in package A before implementation. Any adjustment must update these contracts, player/admin consumers and the matching acceptance cases together.
