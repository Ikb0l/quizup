# Matchmaking, ratings, overtime and tournament qualification

Research date: 2026-09-28. Updated after implementation: packages 1–8 are implemented and locally verified. Native integration, SQL and browser results are recorded in [VERIFICATION.md](VERIFICATION.md). The large-load gate remains open; release preparation is local only. No VPS deployment or GitHub push was performed.

The objective is fair, explainable competition with reliable match ownership and recovery. This includes selected topics contributing to one global rating, topic ratings, top-100 tournament qualification, final-question presentation, and overtime of **3 additional questions, then 5, then 7**. Preserve the current gameplay layout, answer authority, mobile performance, effects and sounds.

There is no algorithm that guarantees a close opponent immediately when a topic has no suitable players. Correct behavior is to explain the wait and offer clearly labeled alternatives. Never silently relax topic choice, rating policy or competitive eligibility to claim a successful match.

**Initial investigation evidence and limits**

The findings and line references in this section describe the pre-implementation audit. See the verification report for the corrected behavior and current limits.

- Read the actual client search/transport, server admission, matchmaker, question selection, gameplay completion, rating receipts/projections, tournament registration/advancement and progression integration.
- Checked Nakama **3.21.1** implementation, matching the pinned Docker image, rather than assuming current documentation describes this runtime exactly.
- Ran **34 client tests and 18 server tests: all 52 passed**. Ten relevant compiled server modules matched fresh TypeScript transpilation of their source. Passing tests establish existing protections; they do not prove the gaps below are safe.
- Six isolated probes reproduced the behaviors in [observations-2026-09-28.json](observations-2026-09-28.json). These used actual local modules with mocked Nakama/storage/sockets. They are not live load tests or evidence of observed production incidents.
- Reviewed the repository production YAML; did not inspect effective live VPS configuration or issue production writes during this planning task. CLI overrides and release-specific files must be checked during implementation/release verification.

**1. Confirmed findings and current rules**

| ID | Finding | Evidence and consequence | Planned correction |
| --- | --- | --- | --- |
| F01 | Reverse matching configuration is misspelled | `server/production.yml:48` uses `revPrecision`. The pinned runtime accepts `rev_precision`, defaults it to false, and the local YAML omits it. One player's wide search can admit someone whose own narrow search would reject them. | Correct both environments, verify effective configuration, and enforce mutual compatibility again before allocation. |
| F02 | Per-session ticket limits are much too high | Production allows 50,000 tickets **per session/party**, local 30,000. This is not concurrent-player capacity. | Small physical-ticket cap plus one server-owned logical search per account, request limits, cleanup and retry budgets. |
| F03 | Selected-topic MMR is ignored by matching | `gameStore.ts:765` fetches category MMR, but `matchmaker.ts:48` replaces it with global MMR. The join packet then displays category MMR (`match-handlers.ts:838`). Probe: global 1000 vs 1000, physics 1800 vs 200, still creates a physics match. | Explicit rating scope; evaluate topic strength for the actual shared topic. Remove the redundant client rating RPC. |
| F04 | Search widening is client-controlled; final hook lacks rating checks | `matchmaker.ts:51` accepts a requested range up to 2000 immediately. The matched hook rechecks topic overlap but not both rating windows. Probe: a 1000/2000 pair with ranges 100/2000 is accepted when delivered to the hook. | Server timestamp, versioned expansion schedule, upper limit, final mutual-range and rating-version validation. |
| F05 | Two replacements fire at 30 seconds | `gameStore.ts:26` schedules range expansion at the same time as strict-topic broadening at `:825`. Probe produced two replacements with different topic sets. Existing transport generation guards prevent some stale results, but this adds avoidable ticket churn. | One serialized search state machine and one expansion schedule. |
| F06 | Terminal ticket removal errors are retried | `nakama.ts:1280` retains every removal error. Probe: ticket-not-found stays in the abandoned-ticket map and `isInMatchmaking()` remains true after repeated cancellation. Pinned Nakama returns this message for an already absent ticket. | Treat the verified terminal error as successful cleanup. Bound retries for transient faults; preserve socket/generation ownership. |
| F07 | Join packets mislabel non-practice modes | `match-handlers.ts:847` sends `ranked` for every non-practice match; `gameStore.ts:1925` applies it. Probe overwrote `tournament` with `ranked`. Settlement has a separate, more accurate mode resolver. | One server mode resolver shared by join, snapshot, countdown, result, history and audio/UI metadata. |
| F08 | Time-zone labels fragment the queue | `gameStore.ts:320` derives a hard region filter from the first part of the browser time zone. This is neither measured latency nor a server region. | Remove it as a hard filter on the single VPS. Only use verified server-region compatibility if multiple hosting regions are introduced. |
| F09 | Exact tournament ties have conflicting outcomes | `endMatch` records a draw, while `tournament-advance.ts:429` can advance the higher seed when both scores are equal. | Resolve overtime before final settlement; bracket and match receipt must agree. A remaining tournament tie requires an explicit tiebreak workflow. |

The following are **existing product rules or missing features**, not evidence that an existing algorithm malfunctioned:

- Strict selections automatically broaden to all child topics at 30 seconds and become bot games at 60 seconds. The new competitive design must replace these automatic changes with explicit player choices; bots currently do not earn ranked MMR.
- Eligible two-human ranked results currently award **+30 / -30 / draw 0** to both global and leaf-topic ratings. Glicko-2 exists in the repository but is not called by the ranked settlement path.
- Surrender/forfeit after questions begin can cost **-60**, while the winner receives +30. This is an explicit penalty multiplier, not Glicko uncertainty.
- There is no topic-level global-rating policy. Rated tournament games also use the ordinary rating path. Tournament MMR prize bonuses separately increase global rating.
- Tournament eligibility currently picks category MMR when present and otherwise falls back to global MMR. It supports minimum/maximum MMR, not a frozen top-N qualification list.
- Daily/weekly/monthly MMR projections write the current absolute rating after their reset. They must not be used as a substitute for a complete global top-100 snapshot or described as MMR earned during that period.
- A 128-slot bracket already supports byes. **100 qualified humans can use 128 slots with 28 byes and bot fill disabled.** This does not require inventing a 100-slot bracket format.

Existing protections to preserve: authenticated rating/identity replacement, same-account exclusion, playable-topic validation, stale socket/ticket handling, optimistic match ownership, scoped cleanup, no-show handling, server answer timing, delayed answer release, frozen completion intent, atomic paired rating updates, idempotent XP/MMR recovery, and unrated direct rematches. Do not rewrite these without regression evidence.

**2. Product rules to implement**

These are proposed defaults for the implementation, not claims about settings already active on the VPS.

| Topic policy | Human match rating | Matchmaking basis | Progress |
| --- | --- | --- | --- |
| Learning | None | Compatible content; competitive skill limits do not apply | Existing eligible XP/progress rules |
| Topic ranked | Selected leaf topic only | That topic's rating | Existing eligible XP/progress rules |
| Global ranked | Global and selected leaf topic | Global rating plus topic compatibility when topic experience is established | Existing eligible XP/progress rules |

Use a clear admin choice with an `inherit` option for children. Store the effective policy and the source of inheritance. Use one resolver in category APIs, queue admission, tournament setup, match creation and settlement. Do not infer eligibility from a topic name, an icon, vocabulary type, or the first selected child.

Rating impact is a function of both topic policy and game mode. Practice, bots, friend challenges and direct rematches override it to unrated. Tournament game rating defaults to the effective topic policy, with an explicit event option to make games unrated; selecting global qualification does not itself make that event's games globally rated or bypass topic approval.

The Play screen must state the rating impact before queueing. A competitive search cannot mix learning-only and rated topics invisibly. A multi-topic selection resolves to one chosen **shared** leaf with the same compatible rules for both players. A global search only includes topics approved for global competition; a topic-ranked search can include several topic-ranked leaves, evaluated individually.

Freeze `ratingPolicyVersion`, `ratingScopes`, `ratingSeasonId`, topic identity/content revision, formula version and overtime rules at match creation. Parent edits, topic deactivation or a setting toggle affect new admissions. Started games retain their frozen rules; an explicit cancellation remains an explicit cancellation. Do not apply a newly enabled global policy to an old completion retry.

Existing topics initially receive an explicit legacy-compatible policy during schema migration. New topics default to learning-only. Global competition is enabled from a reviewed allowlist with adequate content, consistent scoring and reasonable pacing. Preserve historical ratings, receipts, progression and promised existing tournament prizes.

One global rating across unrelated, isolated topic populations is not automatically comparable. Topic inclusion is a necessary control, not proof of equal skill scales. Use common approved content and cross-topic opponents; show topic proficiency separately. Qualification can require published topic coverage for an all-round event. Do not silently force a different mixed-topic game mode.

**3. Matchmaking implementation**

Implement this in two layers: first repair the current Nakama integration, then add rating-policy-aware matching behind a feature flag. Keep the pinned runtime initially; a new matchmaking service or runtime upgrade is not a prerequisite for the immediate fixes.

**Search ownership and lifecycle**

- Introduce a server-owned logical search with authenticated account/session, `searchId`, monotonically changing generation, server `startedAt`, lease expiry, explicit selected topic IDs, rating mode, policy revision and current status. Retain original wait time across a replacement; an expired/cancelled search cannot claim a match.
- States: `searching -> allocating -> matched -> joined`, with explicit `cancelled`, `expired` and recoverable failure paths. Cancellation and allocation compete for the same versioned owner; the winner determines whether to cancel or recover an already assigned match. A cancel response must not report idle while a live allocation still owns the player.
- Extend current compare-and-set ownership rather than relying only on browser generations. One account may have multiple sockets for reconnects/spectating, but cannot own two independent player searches or matches. A second device should recover the existing search or receive its status.
- Final allocation checks both searches, selected shared topic, effective policy, current rating versions, both allowed windows, distinct identities, current account availability and question availability. Claim both owners safely, create one match, finalize the claims, and compensate partial failure with scoped cleanup. Expire/recover abandoned reservations; never clear a newer owner.
- Old clients cannot supply authoritative range, MMR, queue age, ratedness or selected match topic. Use an explicit protocol version and staged capability checks when enabling changed queue rules.

**Skill and topic matching**

- Conservative initial candidate schedule: difference limit 100 for the first 15 seconds, 150 until 30 seconds, then 200. These numbers are tuning candidates, not measured optimal values. Broaden only from server-observed wait time. Both players' limits must hold, so an old wide search cannot pull a new player outside their narrow limit.
- Keep the selected topic set and rating mode unchanged. After 60 seconds, keep the ranked search available and show separate actions to change topics or play an explicitly unrated bot. Do not manufacture a ranked opponent.
- For a single leaf, use its actual rating. For global-ranked play, use the global scope and an additional topic check where there is sufficient topic history. Missing topic history means provisional, not proven weak or proven strong. Never use fabricated certainty from an unchanged `rd` field.
- For several topics, compute the set of leaves acceptable to **both players on that same leaf**. Example: A and B having equal global ratings does not justify a physics match if their established physics ratings differ greatly. Likewise, A finding B suitable in biology and B finding A suitable in physics is not a valid shared-topic witness.
- Prefer a server-generated query with bounded per-topic rating/bound properties. Each per-topic clause must encode both sides' bounds for that leaf; separate one-sided OR expressions are insufficient. The matched hook recomputes the common valid leaves before choosing one. Test query parsing and scoring on Nakama 3.21.1, including boundary equality and empty/missing numeric fields.
- Maintain one logical search. Do not create a ticket per child topic. If a large `All topics` selection needs bounded query partitions, issue a small capped set of physical tickets under the same account owner and cancel all siblings on allocation. Measure worst-case query size, processing time and property disclosure; never silently drop leaves to fit a packet. If the chosen representation cannot meet the budget, resolve that prototype before enabling multi-topic ranked policies.
- Prefer closer candidates within the permitted pool and preserve wait-age priority. Nakama's existing score/time sort is not evidence of globally optimal nearest-neighbor matching. Verify any soft query preference on the pinned engine and measure pairing quality; hard validity cannot depend on query score. No newer Go-only processing hook is assumed to exist in the current TypeScript API.

**Configuration and bounded work**

- Set the correct `rev_precision: true`. For this pinned version, `rev_threshold: 0` leaves the reverse-check timer disabled rather than falling back to one-way matching during a long processing pass. Confirm it in an integration fixture and load test, retaining final server checks regardless.
- Target a small `max_tickets` value, initially 3 to permit controlled replacement/limited partitions. Account-level ownership and rate limits remain necessary because the native limit is per session. Raise it only for a measured bounded representation, not for total player count.
- `max_intervals` controls max-player-count relaxation, not MMR expansion, queue expiry or a 60-second search timeout. With min=max=2 it does not supply the desired widening policy.
- Production currently schedules matching every 3 seconds; local uses 1 second. Verify both, then use the same intended cadence for representative tests. Do not claim a one-second match-found target with a three-second scheduler.
- One serialized expansion operation; bounded backoff with jitter for transient network failures; already-consumed/not-found removals are terminal. Preserve early match-before-ack handling and reject stale generations.
- A failed matched hook can yield a token-only notification in this Nakama version. Keep the current refusal to join a token-only relayed game. Add bounded recovery/requeue of still-current intent for compatibility changes, with a visible terminal error for repeated infrastructure failures. Do not loop forever on an invalid policy or topic.
- Cache policy and content eligibility by revision, with bounded invalidation. Avoid scanning the entire question bank on every expansion and avoid new database work in each running match tick.

**4. Ratings, fairness and qualification integrity**

Keep +30/-30/draw 0 for the first release with repaired matching. Glicko-2 is an uncertainty model, not intrinsically a punishment system; outcomes can move established and provisional players differently. A sudden switch to the unused helper would change player expectations substantially. Evaluate a new formula separately with recorded outcomes and a shadow run before publishing it.

Do not solve motivation with asymmetric ordinary gains/losses. At +30/-10, a 50% win rate produces an average +10 per game; that would turn activity into rating inflation. Reward learning, effort, streaks and participation with XP, achievements and tournament points while keeping competitive rating interpretable.

Implementation requirements:

1. Update only the frozen scopes. Topic-only games must not touch global MMR, global rank tiers, global games-played or global qualification counters. Learning, bot, practice and friend-rematch modes remain explicitly unrated. An unrated outcome can still have a separately eligible progression receipt.
2. Extend the current paired storage transaction/immutable receipts with scope, rules/season version, opponent identity, rating before/after and actual delta. Keep both players and all affected scope receipts in one commit. Retrying a partial projection must never rerun the rating calculation.
3. Read current authoritative ratings at commit, retain optimistic concurrency and preserve intervening awards/other valid changes. A rejected/stale queue or no-show must never produce a phantom loss. Validate finite, bounded ratings; malformed storage must not become a plausible default for tournament eligibility.
4. Recommend an ordinary -30 result for surrender or disconnect after the existing grace period. Use separate published queue cooldowns for repeated abandonment instead of doubling skill loss. A client claiming a network problem cannot obtain loss immunity; verified server cancellation/outage is different from a player's connection dropping. Freeze this policy for in-flight games.
5. Keep direct rematches unrated. Add repeated-opponent monitoring and a short queue preference against immediately recycling the same pair. Use cohort-aware qualification requirements so a tiny repeated-opponent group cannot trivially farm top-100 eligibility. Do not treat shared school IPs as proof of cheating.
6. Measure floor/ceiling effects: clamping a loser's rating at the floor can still inject points into the winner's rating. Do not claim that fixed +30/-30 is exactly zero-sum at bounds. Test repeated low-rated opponents and new-account farming; qualify provisional accounts only after meaningful competitive history.
7. Route new tournament placement rewards to XP/competition points or cosmetics instead of skill MMR. Honor already published legacy MMR bonuses under their frozen policy. Display competitive match rating changes and prize rewards separately.
8. Preserve old historical data when a topic stops affecting global rating. No automatic retroactive deductions or reconstruction of invented match results. Before the first strict top-100 competition under the new policy, publish a competition season and its carry-over/placement rule. A fresh competitive season can exclude old bonus distortion while retaining previous ratings as history; do not silently reset the current global rating.
9. Show provisional status, active rating scope and the actual committed change. Do not present a pending save as a second playable result or replay celebrations on receipt retry. MMR settlement, XP settlement and tournament advancement must have distinguishable status.

**5. Final question and 3/5/7 overtime**

The requested schedule means **15 possible additional questions**: finish regulation; if tied play a complete block of 3; if tied play 5 more; if tied play 7 more. Do not replace it with 3+3 or treat 3/5/7 as cumulative totals.

- Preserve the current score formula, timing, choice release and answer validation. Compare scores at a completed block boundary, not after the first correct answer. Carry scores through overtime. Reset both streak counters symmetrically when an overtime block begins so a tie is not decided by unequal carried streak bonuses; retain each player's historical peak streak for statistics. Announce this rule.
- Add explicit server fields for regulation length, stage (`regulation`/`overtime`), overtime block, block question number, block length, absolute question number and last-question-of-stage. Every intro/question/snapshot/result must describe the same state.
- Keep a single match ID and monotonically increasing question identities throughout the 3/5/7 blocks. Ignore late prior-block packets. Reconnection and spectators resume the correct current stage without replaying score effects or intro sounds.
- Reserve regulation plus at most 15 overtime question copies before play for an overtime-enabled game, within the runtime hard cap. Keep unused reserves server-only, separate from current active question totals. Avoid retaining an entire tournament bank per match. Tournament reserves must come from its frozen content snapshot.
- Do not just pass previous IDs to `selectQuestionsFromList`: its recent-question preference can reintroduce excluded items when underfilled. Introduce a strict in-match exclusion/identity check and never repeat a regulation question as an overtime question. Existing recent-history exclusions may remain soft between different matches.
- Validate bank size and content/media usability before offering the overtime-enabled mode. Small learning banks remain playable under their advertised no-overtime rules; do not reduce a published competitive schedule halfway through the game or synthesize fallback competitive questions.
- Update progression question facts for appended questions. The present `freezeProgressionQuestions` returns once facts exist, so calling it unchanged after adding questions is insufficient. Retain original hashes/indices, append only the new facts, exclude unused reserves from XP, review, analytics and durable completion snapshots, and obey progression caps.
- Run overtime selection before `endMatch` freezes its durable completion request. Settle **once**, after the final winner/draw/cancellation. Keep tournament series wins separate from question blocks: one overtime match is one series game.
- Ranked default after a tie surviving all 15 extra questions: a draw, MMR 0. For elimination tournaments: enter an explicit `tiebreak_pending` workflow and arrange a new tiebreak game through ready checks; do not award the higher seed a hidden win. Proposed limit: two automatic tiebreak replays, then an admin-visible unresolved fixture under published event rules. Check for fresh frozen content across the linked games before each replay; otherwise remain pending for an explicit content/replay resolution. Ordinary rated settlement and series advancement must not diverge; a tied game contributes no winner rating, and the eventual deciding game is settled once. No unlimited overtime loop or random hidden winner.
- Tournament maintenance must recognize a live overtime game. Preserve the existing behavior that a transient `matchGet` failure does not invent a winner; a lost runtime is an interrupted game/replay case, not a seed tiebreak. Include paused events, expired ready checks, both-player disconnects, admin cancellations and best-of series in tests.

For presentation, add one strong final-regulation-question cue and distinct short OT1/OT2/OT3 introductions using the existing visual language. Extend score bursts, streak accents, animated bars, portraits, timer and available sound cues without rearranging the match page. Use transform/opacity or the existing bounded effects layer; no React update for every particle/frame, large animated blur, new mandatory vibration, stacked looping audio, or delay of answer availability for an animation. Respect mute/reduced-motion/background state. Announce decisive outcomes only after authoritative confirmation.

**6. Top-100 tournament qualification**

Separate **what is played** from **who qualifies** in the admin editor:

| Setting | Proposed behavior |
| --- | --- |
| Gameplay topic/pool | Existing tournament content selection and frozen question bank |
| Rating source | Explicit global or specified leaf topic; never implicit fallback |
| Eligibility mode | Open, MMR range, or top N eligible players |
| Competition season/rules | Explicit, frozen and visible |
| Qualification time | Scheduled cutoff and actual database snapshot time recorded |
| Minimum history | Proposed starting rule: 20 qualifying human games and 5 distinct opponents in the chosen season/scope; tune from real population data |
| Activity | Proposed at least one qualifying game in the previous 14 days; this gates entry, not silent rating decay |
| Top N | For the requested event, 100 eligible students |
| Reserves/check-in | Frozen ordered reserve list, check-in deadline and deterministic replacement rules |
| Ties at cutoff | Publish rating descending, qualifying distinct opponents descending, qualifying wins descending, then stable user ID as the final deterministic tie rule; do not depend on signup speed |

Build from authoritative ratings and eligibility facts in a consistent database snapshot, not a paginated client leaderboard or stale projection. Apply eligibility filters **before** selecting N. Store each selected/reserve player's rating, rank, relevant counters and tie ordering along with rules, season and database timestamp. Later matches must not move someone out of an already confirmed qualification list.

Define the snapshot instant as the competitive cutoff; only rating effects committed in that snapshot count. Pending results are visibly pending and cannot be guessed into the ranking. Schedule snapshotting at the advertised time, record timing skew and never label a delayed snapshot as an earlier one. If an event requires an exact historical wall-clock cutoff despite scheduler/settlement outages, implement receipt-history reconstruction and boundary tests before offering that stronger mode. This first version must state its snapshot semantics clearly.

Materialize the snapshot and its eligibility rows atomically, with idempotent job identity and a unique tournament/snapshot version. Registration locks the event and verifies the frozen qualifying/reserve row, user identity, status, capacity and check-in state. List, detail, admin and registration use the same eligibility resolver. Bots, banned/ineligible accounts, provisional players and unavailable ratings must not accidentally fill the top 100.

Use a 128-slot bracket with 28 byes, seeded from the frozen qualification order, with bot fill off. If fewer than 100 eligible humans qualify, show the real number and follow the published minimum-participant rule. Do not silently replace them with bots or unqualified signups.

Send qualification, reserve promotion and check-in notifications only after the corresponding state commits, using idempotent delivery/retry. A Telegram failure cannot undo qualification or create duplicate entries. Show delivery failures to admin without delaying the actual state change. Changing a published qualification policy creates an explicit new version; it must not quietly revoke accepted participants.

**7. Implementation order and completion tracking**

Each package is complete only after its focused regression/integration checks pass. **8/10 packages complete.** Package 9 has passing correctness/native/SQL/browser checks and a smaller completed load run, but the 2,500-match baseline is not established. Package 10 has an additive migration, tested backup restore, artifact manifest and release/rollback instructions; production drain, staged activation and rollback remain operator gates after the capacity requirement is satisfied. Unrun checks are not marked passed.

| Package | Work | Depends on | Completion evidence |
| --- | --- | --- | --- |
| 1 | Direct fixes and regressions for F01, F02, F05-F08: configuration, cleanup, replacement scheduling, mode packets and time-zone filtering | Existing baseline | Focused regressions pass; effective pinned config checked |
| 2 | Shared rating-policy resolver, additive schema/admin/category API, revisioned frozen match rules | 1 | Parent/child/mode matrix; old data and active games preserved |
| 3 | Account search ownership, cancellation/allocation state machine, leases and bounded recovery | 1-2 | Two-tab/device, delayed-response, reconnect and partial-allocation tests |
| 4 | Scope-aware mutual matching, query prototype, server widening, stable topic choice, explicit bot alternative | 2-3 | Single/multi/all-topic fixtures; asymmetric and crossed-topic examples rejected; packet/CPU budget |
| 5 | Scoped MMR receipts/projections, provisional/qualification facts, separate abandonment and prize policy | 2-4 | No duplicate/incorrect-scope changes, concurrent commits and historical compatibility |
| 6 | Overtime server state, strict reserve questions, completion and tournament tiebreak workflow | 2,5 | Regulation/3/5/7 boundaries, exhausted content, reconnect, draws, best-of, exactly-once effects |
| 7 | Final-question/overtime UI/audio and honest search/result/rating labels | 3-6 | Mobile and reduced-motion checks; no answer delay, duplicate cues or layout regression |
| 8 | Qualification snapshots, admin controls, registration/check-in/reserves and committed-state notifications | 2,5-6 | 100-of-128 bracket, exact ties, concurrent registration, snapshot retries and stale projections |
| 9 | Representative load, fairness replay, recovery and security regression | 1-8 | Measured results with thresholds below; reported remaining limits |
| 10 | Staged release, compatible migrations, drain and rollback verification | 9 | Local review first, release manifest, smoke checks, rollback evidence; other VPS apps untouched |

Key edit surfaces: `server/src/main/matchmaker.ts`, `friends.ts`, `config.ts`, `mmr.ts`, `storage-effects.ts`, `match-handlers.ts`, `match-helpers.ts`, `match-completion.ts`, `progression/sources.ts`, `tournament-advance.ts`; `server/src/features/tournaments.ts`, `tournament-experience.ts`; schema migrations and generated manifest; `admin/src` category/tournament/settings types and forms; `client/src/shared/lib/nakama.ts`, `stores/gameStore.ts`, category/profile/leaderboard/tournament stores, `components/game`, match presentation and audio. Keep new policy/queue decisions in focused modules instead of enlarging the existing monoliths further.

**8. Verification and release gates**

Hard correctness invariants have a zero-error target: no self-match; no player owns two games; no out-of-selection or wrong-policy topic; no mismatch against either server-authorized window; no stale cancellation clearing a newer search; no duplicate answer/MMR/XP/series advancement; no bot/practice result entering competitive qualification; no unpublished seed win; no invented rating during a read failure.

Test coverage must include:

- Empty, sparse and dense queues; equal/very different global and topic ratings; single/multi/all selections; new/established/inactive players; rating floor/ceiling; invalid/non-finite storage; different time zones; policy changes during queue and play.
- Crossed-topic compatibility: both one-sided queries pass on different leaves, but no leaf is mutually fair. Exact threshold boundaries, missing rating properties, query escaping/length and both native/runtime admission behavior.
- Rapid cancel/restart, cancellation during add/remove, early match before ticket acknowledgment, two tabs, two devices, old sockets, stale callbacks, late human match during a bot choice, signup/search throttles and failures between both ownership claims and match creation.
- Every rating scope and mode, double/lost acknowledgments, concurrent bonuses, pending durable completion after deploy, epoch/season rollover, reset barrier and unavailable leaderboard projection.
- Ties after regulation, +3, +5 and +7; decisive final answer; duplicate/out-of-order OT events; score/streak policy; unique questions; essential-media failure; server restart; loss of either/both connections; tournament pause/cancel/replay; unused reserves not earning XP.
- Qualification at rank 99/100/101, equal ratings, exclusion before top-N selection, missing category rating with a high global rating, reserve promotion, simultaneous registration, overdue snapshot job, pending rating at snapshot, in-flight result and repeated job execution.
- English/Uzbek narrow mobile layouts, refresh/reconnect during every phase, muted and reduced-motion behavior, audio unlock, score/streak/bar effects, pending progress recovery and tournament navigation.

Load and quality measurement:

- Retain the current 5 Hz authoritative match tick initially. Client animation frames do not require more server ticks. Measure queue load separately from active-match loops.
- Re-establish a 2,500-match baseline with representative questions/answer cadence and 20 tournaments, then increase toward the original 10,000-session/5,000-match target only while headroom permits. Past partial runs do not establish 5,000-match capacity. Report load-generator bottlenecks separately from server limits.
- Exercise 10,000 queued sessions separately, plus a mixed scenario with total session counts stated explicitly. Include uneven topic popularity, large topic selections, repeated expansion/cancel, reconnect bursts and reserve/snapshot jobs.
- Record queue age p50/p95/p99, mutually valid opportunity-to-match latency, rating gaps by topic/provisional state, canceled/stale allocations, ticket count per account/session, matchmaker pass time, RPC/storage latency, CPU, memory/GC, packet sizes and receipt recovery backlog. Overall wait time alone cannot distinguish an empty pool from a slow implementation.
- Initial performance gates: p95 valid-opportunity-to-notification within two configured matchmaker passes; p99 processing time below its scheduler interval; no sustained growing queue, memory or settlement backlog after load stabilizes. Establish hardware-specific CPU/memory headroom during the baseline instead of inventing capacity guarantees.
- Phone target: immediate local press feedback and no added main-thread stall from the new effects; measure frame times/long tasks against the same device's current baseline. A desktop browser run is not proof of Android/Telegram smoothness.

Run the required server suite, client/admin type/build/lint checks and affected SQL/integration/browser suites after implementation. Use feature flags and additive migrations; deploy compatible readers first, then writers, then enable new policy behavior. Keep old completion schemas readable and old frozen rules honored. Drain active matches before restarting Nakama, allow accepted completions to recover, scope container changes to this app, and retain previous images/config plus a rehearsed rollback. A rollback must disable new admissions safely while still settling new-format receipts; do not drop new tables or replay ratings through older rules. Deploy/GitHub publication is not part of this planning change.

**Primary references**

- [Pinned Nakama configuration schema and defaults](https://github.com/heroiclabs/nakama/blob/v3.21.1/server/config.go): `rev_precision`, per-session/party `max_tickets` and configuration parsing.
- [Pinned matchmaker](https://github.com/heroiclabs/nakama/blob/v3.21.1/server/matchmaker.go) and [matching process](https://github.com/heroiclabs/nakama/blob/v3.21.1/server/matchmaker_process.go): reverse-check timer, candidate sorting, consumption and hook behavior.
- [Pinned ticket-removal pipeline](https://github.com/heroiclabs/nakama/blob/v3.21.1/server/pipeline_matchmaker.go): terminal ticket-not-found response.
- [Glickman's Glicko-2 description](https://glicko.net/glicko/glicko2.pdf): uncertainty/rating-period model. Algorithm choice is separate from motivating students and defining a fair qualifying population.
