# XP, levels, titles and achievements — implementation specification

Started: 2026-09-13. Planning completed: 2026-09-14. Status: planned, not implemented. Scope: standalone Beneficial Knowledge / QuizUp.

The requested outcome is a complete player progression feature across gameplay, profiles, topics, administration and operations. This document makes the product and engineering decisions needed to implement it as one coordinated release. The delivery stages below are dependencies within that release, not separate partial products.

Numbers marked as launch defaults are design choices, not measured retention or learning outcomes. They can change during the pre-launch simulation and shadow evaluation. Once real awards begin, their governing rules are immutable and auditable.

## 1. Product contract and boundaries

Players earn permanent experience from eligible play, develop an overall level and independent topic levels, unlock achievements, and choose an earned title and profile cosmetics. A player who loses a well-played battle still makes visible progress. Every award has an understandable explanation and a durable receipt.

| Concept | Meaning | Lifetime and display |
| --- | --- | --- |
| Overall XP | Credited learning activity plus small completion, competition and daily bonuses | Lifetime; never spent; no seasonal reset |
| Overall level | A milestone on the overall XP curve | Starts at 1; launch display cap 100 |
| Topic XP / level | Credited question activity in one playable topic | Independent lifetime track; level 1 through 50 |
| Rating / rank | The existing competitive MMR system | Existing rules and seasonal behavior remain authoritative |
| Achievement | A verified, specific accomplishment with a progress counter | Permanent unless the underlying award is corrected or revoked |
| Title | An earned identity label the player chooses to equip | One equipped globally, including an earned topic title if desired |
| Milestone reward | A deterministic title, frame or profile cover | Automatically owned at the milestone; equipping is optional |

XP measures participation and accumulated experience. A high topic level is not a CEFR/IELTS score, verified expertise, or a mastery assessment. Do not use those claims in labels or marketing. Do not reuse MMR labels such as Bronze, Diamond or Master for XP levels.

Launch includes all supported match modes, topic identity, English and Uzbek, mobile/browser/Telegram presentation, profile visibility, reward recovery, admin diagnostics and correction, and operational verification. Milestone rewards are cosmetics and titles. They do not unlock access to questions, alter timers or answers, change matchmaking or MMR, or provide score advantages.

Coins, paid XP, purchasable titles, loot boxes, a shop, season passes, a new XP leaderboard, referral/social-action rewards, daily quest systems, clubs and AI generation are outside this feature. Donation rewards stay disabled. This avoids introducing another economy before there is a product reason to do so.

A fresh content database can be built later. This feature uses versioned schema migrations and stable identities, works on an empty database, and does not require cleaning or resetting the current question bank. No database reset is authorized by this plan.

## 2. Findings from the current repository

| Existing implementation | Consequence for this work |
| --- | --- |
| [Match finalization](../../../server/src/main/match-helpers.ts) owns score/MMR/statistics and opcode 30 | Capture trusted completion facts here. Do not infer XP from client result screens or mutable profile totals. |
| [Match review construction](../../../server/src/main/match-review.ts) and [archive persistence](../../../server/src/main/match-history.ts) persist participant snapshots | Reuse the archive pathway, but extend it with a dedicated progression source. Review schema 1 lacks all the facts needed for reliable progression. |
| Archive writes retry during the live match's ending grace and termination | An in-memory retry is not a durable award queue. A committed source and recoverable processing queue are required. |
| [Runtime startup](../../../server/src/main.ts) deletes `player_data` achievement keys, strips achievement activities/preferences and recategorizes old badges | Replace this recurring cleanup with a versioned legacy migration before enabling new achievements. Restart persistence is an explicit acceptance test. |
| [Migration 030](../../../server/migrations/030_rewards_deactivation.sql) deactivates badges and donation rewards | Use a new progression catalogue and entitlements. Do not reactivate the legacy badge/coin/donation system as a shortcut. |
| [Tournament completion](../../../server/src/main/tournament-advance.ts) already has placement and legacy reward handling | Add a distinct progression completion event. Do not double-award a best-of series, replayed finalization, bye or bot simulation. |
| [Atomic season migration](../../../server/migrations/050_atomic_season_finalization.sql) uses one PostgreSQL function call | Follow this established pattern for atomic progression writes. |
| Categories have UUIDs and mutable-facing keys; [client category mapping](../../../client/src/stores/categoryStore.ts) exposes both | Persist topic UUIDs, translate route keys at the API boundary, and snapshot names for retired topics. |
| [My Profile](../../../client/src/components/ProfileScreen.tsx), [public profiles](../../../client/src/components/PlayerProfileScreen.tsx), [topic detail](../../../client/src/screens/TopicDetailScreen.tsx) and [results](../../../client/src/screens/game/GameScreens.tsx) already exist | Extend the established product rather than create a parallel profile or play flow. |
| [Public identity authorization](../../../server/src/main/player-profile.ts) differs from detailed friend-only statistics | Add deliberate public/private progression projections; never expose the owner response to another player. |
| [Navigation](../../../client/src/hooks/useAppNavigation.ts) is hash based; results can auto-queue after five seconds | Implement real deep links, Back behavior and celebrations that cannot interrupt a rematch or tournament readiness. |
| Client uses React 18, Zustand and i18next; admin uses React Query/Zod; runtime is Nakama TypeScript with custom PostgreSQL tables | Use installed conventions and versions. No Nakama upgrade or new backend service is needed. |
| [Maintenance runner](../../../docker/tournament-cron.sh) serially invokes unrelated jobs | A progression recovery loop must have an independent cadence, so a slow AI/tournament job cannot hold up rewards. |

The backend remains Nakama plus PostgreSQL. Nakama supplies authentication, RPCs and real-time delivery; application code owns the progression rules and tables. The runtime has isolated VM contexts and no background-thread facility, so correctness cannot depend on module-global queues or timers. See the official [TypeScript runtime restrictions](https://heroiclabs.com/docs/nakama/server-framework/typescript-runtime/#restrictions).

## 3. Exact earning rules

### 3.1 Definitions

- **Accepted answer:** an answer accepted by the existing authoritative match handler before its deadline, belonging to a real participant. A timeout, rejected answer or replay is not an additional attempt.
- **Reward item:** the stable identity of a question for progression. Copies, option reorderings and revisions of the same question retain this identity. Exact duplicate content should resolve to the same identity across topics; genuinely different questions receive different identities.
- **Fresh question credit:** the first eligible attempt on a reward item in the preceding 24 hours, across every mode and topic for that account. A second attempt inside that window gives no additional XP or achievement credit for that item. Repeats do not extend the window. A new eligible attempt after 24 hours starts the next window.
- **N:** the actual server-selected question count, frozen before the first question. Use neither a client's count nor an admin setting read after the match.
- **A:** accepted answers in the match. **E:** fresh eligible question attempts. **C:** correct answers among E. Within one match, a duplicated reward item contributes at most once, using its first accepted occurrence.
- **Engaged completion:** a naturally completed match/session with N at least 3 and A at least `ceil(0.8 × N)`. Accuracy is not a condition for completion XP.
- **Achievement match:** an engaged completion with N at least 7, E at least `ceil(0.8 × N)`, and at least one correct fresh answer. Individual achievements can impose stricter conditions.

Question freshness and achievement facts are evaluated before XP caps. Reaching a cap does not stop playing or hide valid achievement progress. An eligible exposure at the cap still starts its question freshness window; switching modes cannot create a second credit opportunity.

### 3.2 Launch XP calculation

| Component | Overall XP | Topic XP |
| --- | ---: | ---: |
| Each fresh accepted question attempt | 4 | 4 |
| Correct answer on that attempt | +8 | +8 |
| Engaged completion | `2 × min(E, 7)` | 0 |
| Eligible competitive win | +5 | 0 |
| First learning day qualification | +25 once per reward day | 0 |

Mode multipliers apply to question and completion components. Ranked human-versus-human and human-versus-human tournament games use 100%. Practice, bot matches and friend challenges use 75%. This gives an exact 3 XP for an attempted question and another 6 for correctness in those modes. Round down the completion component once after its multiplier. Daily qualification has no multiplier.

A competitive win bonus requires a human-versus-human ranked or tournament game, natural completion, engaged completion by both players, and at least `min(3, N)` fresh question attempts by the recipient. It is limited to the first three qualifying encounters with that opponent per reward day. It is not paid for a surrender, no-show, bot victory or friend challenge. Achievement win counters use the same encounter limit and require an achievement match by the recipient and engaged completion by the opponent. This keeps the owner's award independent of when the opponent's progression queue is processed.

**First learning day qualification:** accumulate five fresh attempts and at least one correct fresh answer in engaged completions during that reward day. Short sessions can combine to reach five. This awards +25 overall XP once; it does not multiply later XP. Failure to play tomorrow never removes XP, an unlock or a level.

**No difficulty or speed multiplier at launch.** Existing difficulty labels are editorial classifications, and reading questions take different amounts of time. Preserve difficulty/type evidence for analytics, but do not build the economy around those labels. Existing score timing remains unchanged.

### 3.3 Mode and termination matrix

| Event | Question XP | Completion / win | Achievement treatment |
| --- | --- | --- | --- |
| Normal ranked human match | 100% | Completion; eligible win | Learning and eligible competitive counters |
| Normal human tournament game | 100% | Completion; eligible win | Same, plus verified tournament event achievements |
| Friend challenge | 75% | Completion; no win bonus | Learning counters; no competitive victory achievements |
| Practice or bot game | 75% | Completion; no win bonus | Learning counters; no human victory/champion achievements |
| Participant voluntarily surrenders | 0 for that participant | 0 | No credited event for that participant |
| Opponent wins because someone surrenders or disconnects | Fresh answered questions only, at mode rate | 0 | Question-learning counters only; no completed-match/day/perfection/win counters |
| Reconnected before the server ends the game | Normal rules | Normal rules | Rejoining is not a new source or award |
| Participant forfeits after disconnect grace | 0 for forfeiting participant | 0 | No credited event for that participant |
| Both disconnect; waiting timeout; insufficient questions; cancelled practice | 0 | 0 | No counters |
| Tournament bye, administrative auto-advance, simulated bot-vs-bot game, spectator | 0 | 0 | No played-game achievement credit |
| Review of an archived answer | 0 | 0 | No counters; seeing the solution is not a new attempt |
| Match interrupted before a durable completion record | No confirmed award | 0 | Show an interruption/unconfirmed state; do not fabricate a result |

A human playing a tournament bot uses the bot learning rate regardless of the outer tournament flag. Every real game in a best-of series can earn question XP once. Series resolution and placement do not create another copy of those game awards.

### 3.4 Limits and deterministic allocation

Launch safety ceilings are **3,000 overall XP per reward day**, with **1,000 of that available from practice, bot and friend-challenge components combined**. The daily +25 is within the overall ceiling but outside the secondary ceiling. There is no XP achievement bonus, recursive milestone XP or uncapped tournament placement XP.

The reward calendar is UTC with a server-computed reset instant. The UI displays that instant in the player's local time. Browser time, timezone edits and reconnects cannot move a reward into another day. In particular, Uzbekistan sees the reset at 05:00 local time under its present timezone; the UI should format the instant rather than hardcode this string.

Apply each participant's sources in their persisted capture order. Within a source, allocate the remaining daily budgets to question components in question order, then completion, competitive win and daily bonus. Topic credit equals the amount actually granted for each question; global-only bonuses never feed a topic. A partly capped question can receive a smaller integer grant, with the same amount in its topic. The receipt records requested, granted and capped values.

Reward day and freshness timestamps come from the immutable server completion facts. A late processing retry uses the original day and version. Capture assigns a per-user sequence under a row lock. Rare delayed capture that arrives behind a newer source remains deterministic in capture order; freshness uses a conservative rule that does not grant an older item when a newer credited exposure already occupies its 24-hour window. Do not silently reorder already committed awards.

Keep human-facing explanations simple: “Repeated questions already credited,” “Practice XP,” or “Today's XP limit reached — resets at …”. Detailed detection thresholds belong in diagnostics, not error messages.

### 3.5 Worked examples

| Example, all questions fresh and budgets available | Overall XP before daily bonus | Topic XP |
| --- | ---: | ---: |
| Seven-question ranked win, five correct, both players engaged | `28 + 40 + 14 + 5 = 87` | 68 |
| Same performance, loss or draw | `28 + 40 + 14 = 82` | 68 |
| Seven-question practice, five correct | `21 + 30 + floor(14 × .75) = 61` | 51 |
| Thirty-question practice, twenty correct | `90 + 120 + 10 = 220` | 210 |
| Seven-question perfect ranked win | `28 + 56 + 14 + 5 = 103` | 84 |
| Replay of the same seven credited questions inside 24 hours | 0 | 0 |

The first example also qualifies the day bonus, taking the first award to 112 overall XP. It crosses level 2's 100-XP threshold. A 30-question session earns through its answers; it does not receive thirty copies of a fixed match reward.

## 4. Level curves and milestone rewards

Use explicit integer threshold arrays in the published catalogue. The generating formulas are:

```text
Overall XP to enter level L = 100(L−1) + 25(L−1)(L−2)/2, 1 ≤ L ≤ 100
Topic XP to enter level L   = 120(L−1) + 30(L−1)(L−2)/2, 1 ≤ L ≤ 50
```

| Level | Overall cumulative XP | Topic cumulative XP |
| --- | ---: | ---: |
| 1 | 0 | 0 |
| 2 | 100 | 120 |
| 5 | 550 | 660 |
| 10 | 1,800 | 2,160 |
| 20 | 6,175 | 7,410 |
| 30 | 13,050 | 15,660 |
| 50 | 34,300 | 41,160 |
| 75 | 74,925 | — |
| 100 | 131,175 | — |

The API returns cumulative XP, level start, next threshold, XP inside the level and XP remaining. Every UI uses those values; it does not guess a level from rating or duplicate a changing formula. Crossing several levels in one award unlocks every crossed milestone atomically, with one combined celebration. At the launch cap, XP continues accumulating; display “Level 100 · Max level” or “Topic level 50 · Max level,” with lifetime XP and no invented next threshold. Future level extensions use already accumulated XP.

| Overall milestone | Automatically granted reward |
| --- | --- |
| Level 2 | “Curious Mind” title |
| Level 5 | Coral Outline profile frame |
| Level 10 | “Explorer” title and Constellation profile cover |
| Level 20 | “Dedicated Learner” title and Laurel profile frame |
| Level 30 | Open Library profile cover |
| Level 50 | “Knowledge Seeker” title and Scholar profile frame |
| Level 75 | Night Library profile cover |
| Level 100 | “Lifelong Learner” title and Centennial profile frame |

For each playable topic: level 5 unlocks “{Topic} Explorer,” level 15 “{Topic} Enthusiast,” level 30 “{Topic} Veteran,” and level 50 “{Topic} Trailblazer.” These are parameterized catalogue titles tied to the topic UUID, not thousands of separately maintained translations. Treat these as launch copy; EN/UZ labels and long topic-name layouts are reviewed before catalogue publication.

Frames and covers apply to owner/public profile identity. Other surfaces show the selected title and compact level only where there is room. Live arena portrait borders, leader crown/fire, answer colors and timing keep their existing gameplay meaning; do not replace them with cosmetic frames.

No reward requires pressing Claim. A celebration's “Equip” or “View rewards” action is separate from ownership. Dismissed, missed, offline or reduced-motion celebrations cannot lose a reward. New rewards do not automatically replace a player's chosen identity.

### Pacing model

These are arithmetic scenarios, not estimates of actual player behavior. Assume fresh seven-question sessions at five correct answers, no cap, one topic, and play on every day shown. Ranked sessions are approximated at 85 overall XP; practice is 61. Each active day earns +25.

| Scenario | Overall XP/day | Reach overall 10 / 50 / 100 | Reach topic 10 / 50 |
| --- | ---: | --- | --- |
| One practice per day | 86 | 21 / 399 / 1,526 days | 43 / 808 days |
| Three ranked matches per day | 280 | 7 / 123 / 469 days | 11 / 202 days |
| Ten ranked matches per day | 875 | 3 / 40 / 150 days | 4 / 61 days |

This intentionally gives early rewards quickly and long-term milestones slowly. The practice-only endpoint is particularly long: level 100 is a lifetime goal, not a required product completion target. Pre-launch simulation must also cover longer practice sessions, weak/strong accuracy, repeated small question pools, irregular attendance and distribution across topics. Preserve first-session reward visibility without promising a level-up for every possible performance.

## 5. Achievement catalogue and identity

Launch with a finite, fully specified catalogue. Each threshold in a family is a separate award instance, grouped into one expandable family in the UI. Counters measure progression-era activity only. All requirements, filters and rewards are visible; there are no hidden achievements that require guessing.

| Family / stable definition prefix | Exact criteria | Thresholds / reward |
| --- | --- | --- |
| First Steps / `first_completion` | One achievement match in any supported mode | 1; badge |
| Regular Learner / `completed_sessions` | Count achievement matches | 10, 50, 100, 500; badge at each tier |
| Correct Thinking / `correct_answers` | Correct fresh question credits across all eligible sources | 50, 250, 1,000, 5,000; badge at each tier |
| Making Time / `learning_days` | Distinct qualified reward days; need not be consecutive | 7, 30, 100, 365; badges; “Consistent Learner” title at 30 |
| Curious Explorer / `topic_breadth` | Number of distinct playable topics at level 5 or above | 3, 5, 10, 20; badges; “Across Topics” title at 5 |
| First Victory / `human_wins` | Qualified human competitive wins under the opponent limit | 1, 10, 50, 250; badges; “Competitor” title at 50 |
| Clean Sweep / `perfect_match` | Count normally completed matches with all N questions correct and fresh, N at least 7 | 1, 10, 50; badges; all supported play modes allowed |
| Learning From Mistakes / `corrected_items` | Distinct reward items answered incorrectly, then correctly in an eligible attempt at least 24 hours later | 10, 50, 100; badges; “Persistent Learner” title at 50 |
| Tournament Debut / `tournament_debut` | Complete two human achievement games in one eligible tournament | 1; badge |
| Tournament Champion / `tournament_champion` | Count eligible completed tournament wins with at least two actual human achievement games in each | 1, 5; badges; “Tournament Champion” title at 1 |

This is **30 global achievement awards**, counting the individual thresholds above. Topic milestones are the four title milestones in section 4, shown within the topic track rather than inflating the global achievement total. A high-volume learning achievement does not award more XP and start a reward loop.

An eligible tournament is an admin-managed event marked progression-eligible before registration opens, with at least eight real checked-in participants and final, valid placement. A bot-influenced champion/placement is ineligible for the champion title at launch; human games within that tournament still count normally. Byes and walkovers do not satisfy the two-game condition. For a best-of series, individual played games can satisfy the condition; the final champion event remains unique per tournament/user. Fewer-than-eight-player events can still award ordinary game XP and learning achievements. Tournament settings explain these distinctions before entry.

A later cancellation, disqualification or corrected result goes through the correction workflow. A gameplay win is never inferred from legacy MMR bonuses or a title the user typed into their name.

### Ownership, selection and visibility

- One equipped title, one profile frame, one cover, and up to three featured achievements. Defaults remain available; an empty title/showcase is valid.
- Equip accepts only an active entitlement owned by the authenticated account. Duplicate showcase selections and invalid slots are rejected. All selections save together with an expected profile version to prevent two devices silently overwriting each other.
- Title and achievement definitions are platform-created and translated. Display names remain independent and use existing Unicode/name handling.
- Default public identity can show overall level. Only deliberately equipped titles/cosmetics and pinned achievements are public. Detailed topic XP, learning-day history, event receipts, cap usage and unpinned achievements are self/mutual-friend or owner-only as specified below.
- Settings: `showPublicProgression` defaults true, `topicProgressVisibility` defaults `friends` with `private/friends/public`, and `achievementCollectionVisibility` defaults `friends` with the same options. Turning off public progression removes all progression decoration for strangers, including from compact identity surfaces.
- Equipping a topic title or pinning a topic-related accomplishment explicitly previews its public disclosure. The title can be publicly shown even if the rest of that topic history is private; the editor states this beside Save.
- Mutual blocks and disabled-account rules override every visibility preference. Public-facing reads return a generic unavailable response when visibility checks fail.
- Other players never see raw XP receipts, question-level credit history, suspicion indicators, cap usage or private activity dates. Following a player alone does not grant friend-level access.

## 6. Topic identity and content changes

Award a question's topic XP to its actual playable leaf-topic UUID frozen in the source. Selecting a parent, mixed category or tournament must not award the same question into both parent and child tracks. Parent pages show an aggregate summary of child activity, explicitly labeled, and do not have a second level track. Unfollow/refollow does not reset progress.

Introduce a small stable topic identity registry: immutable UUID, current category link, route-key aliases, current localized label and archived label. Normal category rename/reparent/archive operations update this registry without touching historical awards. A recreated category with the same text key is a different topic unless an explicit mapping associates it with the existing identity. Do not reuse deleted UUIDs.

Question imports/edits preserve a `progression_item_id`. During adoption, initialize it from the existing question identity and map exact equivalent content using the existing auditor's case/punctuation-preserving canonicalization. This is identity setup, not content deletion or factual certification. Different editorial copies with unresolved identity remain a documented residual risk, bounded by the mode/daily limits. Known aliases share a credit window across topics.

Editing an explanation, answer order or wording does not erase a player's prior exposure or award a second historical credit. When content is truly replaced, the editor explicitly chooses a new reward item. The source records item ID, question revision and content hash. A broken or removed question does not invalidate all historical learning by default; an explicit correction references affected source IDs if needed.

Retiring a topic preserves its level, earned titles and history with an “Archived topic” state and no Play button. A merge/split requires an admin migration with an impact preview: map identities or move ledger scopes once, deduplicate item credit, preserve provenance, and never add the same historical XP twice. Account XP is not increased by moving a topic. A future from-scratch content rebuild uses an explicit identity mapping; it must not silently relabel old experience as newly authored subject expertise.

## 7. Backend award lifecycle

```mermaid
flowchart TD
  A[Authoritative match outcome] --> B[Commit archive and immutable progression sources together]
  B --> C[Try bounded immediate award application]
  B --> D[Durable pending queue]
  D --> E[Independent recovery runner]
  C --> F[Atomic PostgreSQL award function]
  E --> F
  F --> G[Ledger, totals, counters, unlocks, entitlements and receipt]
  G --> H[Committed notification outbox]
  H --> I[Private Nakama notification]
  I --> J[Client refreshes owner snapshot and receipt]
  J --> K[Results, profile, topic progress and collection]
```

### 7.1 Capture before confirmation

1. Resolve the active progression epoch, eligibility and immutable rules/catalogue versions at match creation. Keep those versions for the entire match, including reconnects. Cohort eligibility is per participant, not inferred from the opponent's client version.
2. At completion, build a pure outcome object from authoritative state. Separate outcome construction from existing MMR/statistics side effects so progression capture is not skipped when an unrelated side effect fails.
3. In one SQL function/statement, persist every human participant's archive and progression source, assigning per-user source sequence numbers in sorted user-ID lock order. Freeze completion time and facts before retries. A repeated capture with the same key and hash returns the existing source. A conflicting hash is quarantined and alerted, never overwritten.
4. Only after the source commit, mark progression as `pending` or attempt immediate application. A match result can show scores before award application, but must not present guessed XP as earned.
5. Call the award function for each eligible participant with a small execution budget. If processing is busy or temporarily fails, the committed source remains pending and the recovery runner handles it. It must not wait indefinitely in the match loop.
6. Send the normal match result and a participant-only progression state hint. Send individual receipts through an authenticated RPC/targeted notification, never an all-player/spectator broadcast.

The durable boundary is explicit: **a source that committed is recoverable after process death; uncommitted in-memory match state is not**. If the capture response is lost, an owner read checks whether the source exists. If the database was unavailable and the server dies before any capture, show “This result could not be confirmed,” not a promise that XP will arrive. Full recovery of arbitrary unfinished matches is outside this feature; its absence must not be disguised as a recoverable award. This limitation is tested and disclosed in operational documentation.

Zero-question cancellations may have no normal review archive today. They still get a bounded terminal source/receipt when progression was enabled, explaining why no XP was awarded. They never produce synthetic question facts.

### 7.2 Trusted source schema

Store a versioned, bounded source with:

- Source kind: `match_completed`, `tournament_completed`, `admin_correction` or `catalogue_reconciliation`; epoch, stable source ID, owner and per-user sequence.
- For a match: runtime match ID, logical tournament game/series ID where applicable, authoritative mode, completion reason, actual N, accepted answers, human/bot flags, winner, opponent reference and completion time.
- Per question: item ID, source question ID/revision/hash, actual topic UUID, first accepted answer's correctness, accepted/timed-out state and server timing evidence. Never reconstruct this from a client's reported score. Do not duplicate full passages/options already stored in the participant archive.
- Rules version/hash, catalogue version, eligibility flags, reward day, archive schema version, captured time and source hash. Source identity does not include the rules version: republishing rules cannot create another award for the same game.
- For tournaments: stable tournament ID, finalization version, eligible participant count, actual human games, placement and bot-influence flags, derived from committed tournament records.

Resolve a tournament game's stable identity from the bracket match and game ordinal. A reconstructed runtime or administrative replay of the same logical game cannot create a second progression event. An explicitly voided/replaced game requires a correction before a replacement can count. Ordinary rematches use a genuinely new game ID and remain subject to question/opponent limits.

### 7.3 Atomic application and concurrency

Use a PostgreSQL `apply_progression_source(source_id)` function invoked by a single `nk.sqlQuery` call. Do not spread `BEGIN`, writes and `COMMIT` over independent Nakama calls. This follows migration 050 and the SQL API surface in the [pinned Nakama 3.21.1 implementation](https://github.com/heroiclabs/nakama/blob/v3.21.1/server/runtime_javascript_nakama.go).

Inside the function:

1. Lock the user's progression account, then the requested source. If an earlier source remains pending, return a retryable ordering status; never skip it and consume the later source's daily budget first.
2. Return the original receipt immediately if already applied. Check epoch, source hash, account status, allowlisted mode/reason and supported evaluator version.
3. Resolve fresh item credits under the account lock. Apply per-day budgets, opponent counters and integer arithmetic. Store item-level credit decisions so a repair can explain the original result.
4. Insert immutable ledger entries, update total/topic XP and achievement counters, derive levels, and discover every newly satisfied milestone/achievement.
5. Insert unlocks and entitlement grants with unique keys. An item granted by multiple valid milestones stays owned until all its valid grants are revoked.
6. Build a durable receipt with before/after totals, actual component grants, topic deltas and unlocked IDs. Increment the account revision exactly once for this application.
7. Insert any persistent inbox entry and notification-outbox record, then mark the source applied in the same transaction. Commit all changes together.

Any failure rolls back the entire application. A unique “claimed” record must never commit separately before the actual reward. Separate gameplay/rating records are not magically included in this transaction; their existing semantics require independent regression coverage.

Use deterministic lock ordering for operations affecting more than one account. Cap lock/statement duration and retry deadlocks with bounded backoff. Queue selection may use `FOR UPDATE SKIP LOCKED`, but queue rows and accounting locks have different purposes: skipped work is retried, never treated as completed. PostgreSQL documents this distinction in [queue-style locking](https://www.postgresql.org/docs/15/sql-select.html#SQL-FOR-UPDATE-SHARE) and [row-lock behavior](https://www.postgresql.org/docs/15/explicit-locking.html#LOCKING-ROWS).

### 7.4 Recovery and notifications

- Add a progression-only maintenance process invoking `_cron_progression_reconcile` every 10 seconds, independently of the existing serial tournament/AI runner. Use the existing protected service-RPC authentication pattern; never expose the service key to clients.
- Each invocation processes at most 50 sources and stops at a two-second wall-time budget, then returns a continuation/backlog summary. Application transactions are short and independent; no lock is held across calls.
- Use retry delays of 10, 30, 60, 120 and 300 seconds, capped at five minutes. After ten unsuccessful attempts, mark the source for operator attention. Preserve the source and error class; never silently drop it.
- A poisoned earliest source blocks that user's later accounting until retry or an audited terminal decision. It must not block other users. The UI explains that rewards are delayed; admin diagnostics show the blocking source.
- Persist the notification intent inside award application. Delivery is at least once; deduplicate by event ID. Failure to send a socket notification cannot roll back XP or lose an unlock.
- Reserve a checked, unused notification code (proposed 130) with `{type: 'progression_changed', revision, sourceId}` for the owner. Add it to the central client handler without changing chat/challenge codes. Recheck the registry at implementation time.
- Insert persistent milestone inbox entries using a unique progression event key and new `progression_reward` notification type. Update the database type constraint, destination resolver, localization and notification settings together. Ordinary XP increments do not each create inbox clutter.
- Clients refresh on relevant notification, post-match entry, reconnect and foreground return. Lost socket events are recovered by normal authenticated reads. No constant background polling on every screen.
- A daily reconciliation compares applied sources, ledger sums, snapshots and unlock grants. Repair is an explicit replay/correction operation using the original version, not a blind addition to totals.

## 8. Data model and migrations

All player-specific tables reference the Nakama user UUID and participate in account deletion/export. Use application-owned tables; do not store authoritative XP in publicly writable user metadata. The following logical tables are the required responsibilities; compatible tables may be combined when the constraints remain clear.

| Table | Required data and integrity |
| --- | --- |
| `progression_releases` | Immutable rule/catalogue JSON, evaluator version, threshold arrays, hashes, publication metadata and activation time; separate pointer to current active version |
| `progression_topic_identity` | Stable UUID, current category link, aliases, archived flag and localized labels; restrict accidental identity deletion |
| `progression_item_aliases` | Source question/revision or exact-content identity mapped to stable reward item ID; retain lineage through content edits |
| `progression_accounts` | `(epoch_id, user_id)` key; overall XP, revision, capture/applied sequence, counters, selected title/frame/cover, visibility settings and enrolment time |
| `progression_topics` | `(epoch_id, user_id, topic_id)` key; topic XP, revision and counters; derived level is either computed or validated against XP |
| `progression_sources` | Unique `(epoch_id, source_kind, logical_source_id, user_id)`; immutable facts/hash/versions, per-user sequence, processing status, attempts, next retry, receipt and errors |
| `progression_ledger` | Immutable line entries keyed by source/component/scope/item; requested/granted XP, topic, version and correction reference; zero-credit receipt decisions need not create zero-value ledger rows |
| `progression_user_items` | `(epoch_id, user_id, reward_item_id)` key; latest credited exposure, first incorrect/correct facts, unique correction-achievement marker and evidence references |
| `progression_daily` | `(epoch_id, user_id, reward_day)` key; total/secondary budgets used, qualifying attempt/correct counts, qualified-day and bonus-processed flags |
| `progression_opponent_daily` | Owner/opponent/day key and qualified encounter count; serialization under owner lock; no IP or device identity in this table |
| `progression_achievements` | User, stable definition/tier/scope, earned time, evidence source, catalogue version and valid/revoked status; unique per lifetime award |
| `progression_entitlement_grants` | User, item ID, granting milestone/achievement/correction and validity; unique per grant; owned inventory is the union of valid grants |
| `progression_showcase` | User and slot 1–3, owned achievement ID; unique selection and order |
| `progression_delivery_outbox` | Event ID, owner, revision, payload key, attempts and delivery state; immutable delivery identity |

Use `bigint` for XP/counters and an explicit supported integer range compatible with JavaScript safe integers; RPC serializers reject an out-of-range value rather than silently lose precision. Database totals cannot become negative. Normal awards are nonnegative; only audited correction source kinds may create signed ledger deltas. Store UTC timestamps with an unambiguous unit in API names.

Accounting invariant: overall XP is the sum of global-scope ledger entries; each topic total is the sum of entries for that topic scope. Topic question entries mirror the corresponding global question grants. Never add both scopes together when calculating a daily budget, headline XP or economy metric. Global-only bonuses have no mirrored topic line.

Indexes: pending sources by `(status, next_attempt_at, id)` with a partial index; sources by `(user_id, epoch_id, sequence)`; ledger/receipts by owner and descending time/ID; owner/topic totals; unique unlock/grant keys; undelivered outbox rows. All owner collections use cursor pagination. Do not use full ledger scans or N+1 per-topic requests to render a profile.

Migrations, allocated after the current highest migration at implementation time (currently 059): (1) identities and catalogue; (2) account/source/ledger/counters; (3) atomic capture/apply/correction functions; (4) entitlements/showcase/notification compatibility; (5) checked catalogue seed and legacy-cleanup transition. Fresh installation and upgrade use the same sequence. Avoid schema repair or data-deleting loops on ordinary server startup.

Keep the legacy coin/badge/donation tables separate. If old startup cleanup still needs to run, make it a one-time migration scoped strictly to legacy data. Use distinct new settings/notification names so an accidentally rolled-back older runtime cannot strip the new preferences.

Launch from a new progression epoch at an explicit activation timestamp. Existing users begin at level 1/zero XP when enrolled; historical MMR, old wins and summary-only archives are not converted into invented XP. The UI explains “Progression tracks play from [date].” An optional future historical import would need verified facts and a separately idempotent import source; it is not part of launch.

Keep sources, receipts, ledger and earned ownership for the lifetime of the account, subject to account deletion. Expire delivered outbox payloads after 30 days, operational error detail after 90 days, and rolled-up daily/opponent budget rows after 90 days once no pending source targets them. Keep compact qualified-day and item evidence necessary for achievements/replay. Old-source repair reconstructs expired working counters in a shadow rebuild; it never bypasses the original cap. A replay refuses missing required evidence instead of producing an approximate award.

## 9. API and client state contracts

All normal RPCs require a session and apply existing account/ban/block checks. The only player mutations are profile selections, visibility and acknowledgement. There is no public `add_xp`, `unlock_achievement`, `claim_reward` or trusted client score endpoint.

| RPC | Input | Response / authorization |
| --- | --- | --- |
| `get_progression_catalog` | Known catalogue hash, optional locale | Versioned definitions, level thresholds, mode explanation, reward assets and availability; no private player state |
| `get_my_progression` | Optional known revision | Owner totals, level thresholds, three nearest goals, pending status, selected identity, privacy and current cap/reset information |
| `get_my_topic_progression` | Topic keys/UUIDs, or cursor/filter | Resolve to stable identities; return at most 50 topic rows, including archived topics when requested |
| `list_my_achievements` | Scope, family, locked/unlocked filter, cursor | At most 30 award instances per page, exact progress and requirements; grouped client view |
| `list_my_rewards` | Title/frame/cover filter, cursor | Owned and eligible locked catalogue items, source requirements and current selection |
| `get_progression_receipt` | Match ID or source ID | Owner-only terminal/pending receipt; membership checked before source lookup disclosure |
| `list_progression_receipts` | Cursor, mode/topic filter | Owner-only XP history; default 20, maximum 50 |
| `get_player_progression` | Target user ID, section/cursor | Limited identity/collection projection under block and visibility policy; never owner budgets, item facts or receipts |
| `update_progression_profile` | Expected revision, selected owned item IDs, 0–3 showcase IDs, visibility settings, request ID | Atomic validated change, new revision; reject stale saves with current selections |
| `ack_progression_celebrations` | Explicit source/unlock IDs actually presented, maximum 50 | Idempotent acknowledgement; never affects ownership or XP |

Prefer embedding a small privacy-filtered `progressionIdentity` in existing profile/People/leaderboard projections so each row does not create another RPC. Bound bulk identity lookup to the existing page's users and use a constant number of queries. Unknown/missing progression fields mean “not available”; a mixed-version client must not render them as a real level 0.

Example owner result receipt; UUIDs shortened only for readability:

```json
{
  "schemaVersion": 1,
  "sourceId": "source-uuid",
  "matchId": "runtime-match-id",
  "status": "applied",
  "rulesVersion": "xp-v1",
  "catalogueVersion": "identity-v1",
  "revision": 1,
  "overall": {
    "xpBefore": 0, "xpAfter": 112, "delta": 112,
    "levelBefore": 1, "levelAfter": 2,
    "levelStartXp": 100, "nextLevelXp": 225, "xpRemaining": 113
  },
  "components": [
    {"key": "questions", "requested": 68, "granted": 68},
    {"key": "completion", "requested": 14, "granted": 14},
    {"key": "competitive_win", "requested": 5, "granted": 5},
    {"key": "learning_day", "requested": 25, "granted": 25}
  ],
  "topics": [{"topicId": "topic-uuid", "delta": 68, "xpAfter": 68, "levelAfter": 1}],
  "unlocks": [
    {"kind": "title", "id": "curious_mind"},
    {"kind": "achievement", "id": "first_completion_1"},
    {"kind": "achievement", "id": "human_wins_1"}
  ],
  "limitations": [],
  "nextCursor": null
}
```

A receipt's before/after values describe that source, not necessarily the account's current total. If another device has already advanced further, refresh the account snapshot and animate only the source delta. Never replace a newer snapshot with an older receipt.

Response states are `disabled`, `unconfirmed`, `pending`, `applied`, `ineligible` and `review_required`. A correction produces its own applied receipt linked to the original; original receipts retain provenance and expose a correction reference. `ineligible` includes a stable reason code and zero delta. Transport failure is separate from these server states.

Malformed cursors, oversized payloads, unsupported filters, unowned selection IDs and attempts to select another user's receipt fail without partial mutation. Use field allowlists and stable error codes such as `INVALID_SELECTION`, `STALE_REVISION`, `PROGRESSION_UNAVAILABLE` and `RECEIPT_UNAVAILABLE`. Return only safe reason text, not SQL/runtime errors.

Initial server-side rate budgets: progression reads 60/minute/account, receipt polling 30/minute/account, identity/profile mutations 10/minute/account. Bulk-page reads count as one request but have hard page limits. Fit these into the existing limiter and test legitimate reconnect/rapid-navigation bursts; these are operational starting values, not UI cooldowns.

### State ownership and refresh

Add `progressionStore.ts` for the authenticated owner's snapshot/catalogue/receipts and a separate target-keyed public projection cache. Keep request-generation guards consistent with current profile stores. Clear all private state, pending celebrations and persisted cache on logout/account switch. Public caches include viewer identity and visibility revision and are invalidated on block/friend/privacy changes.

The server returns an overall revision and per-topic version. Ignore older responses. Do not optimistically add XP or mark an achievement unlocked; only selection previews can be optimistic, with rollback on failure. Cache the immutable catalogue by hash and invalidate it when a source references another version.

On the result screen, fetch a receipt immediately. For pending sources, retry after 1, 2, 4, 8 and 15 seconds while the screen is visible, then stop that foreground loop. Keep the queued status and provide Refresh; subsequent account foreground events and notifications recheck. Switching screens/unmounting cancels polling and leaves durable recovery to the server. Pending awards do not disable Play again.

## 10. Complete player UI

Use the established coral/charcoal/white product palette and Montserrat typography. Preserve the purple People stage, compact arena portraits, existing navigation sizing, topic wrapping and clear action colors. Introduce dedicated progression tokens/classes rather than another layer of unrelated global overrides.

### 10.1 My Profile

Keep the existing identity, MMR, follow counts and edit controls. Add a clearly labeled level chip and selected title to the name area. Below it, add a compact “Your progress” card with the overall progress bar, XP remaining and one next milestone. Tapping the card opens the progression hub. Add the three featured achievement badges with accessible labels and a Manage action. The current Topics/Overview/History sections remain usable.

```text
┌──────────────────────────────────────────┐
│ [Portrait]  Display name      Level 12   │
│             Explorer                    │
│             Silver · 1,240 MMR           │
│ Edit profile             Followers …    │
├──────────────────────────────────────────┤
│ Your progress                           │
│ Level 12   ━━━━━━━━━━━────  Level 13     │
│ 185 XP to next level       View journey │
│ Next reward: Dedicated Learner at 20    │
│ [Badge 1] [Badge 2] [Empty slot] Manage  │
├──────────────────────────────────────────┤
│ Topics          Overview         History│
└──────────────────────────────────────────┘
```

Wireframes illustrate composition, not real account data. Implement live values only. A new account shows level 1, zero XP, the actual first milestone and an appropriate Play action; an API failure shows Retry without resetting an existing display to zero.

### 10.2 Progression hub and milestone journey

Route `#/progression`, entered from Profile and optionally the home identity card. This is a feature route, not another bottom-navigation item. Header shows overall level/XP, a concise “How XP works” sheet and next reset time when relevant.

Sections: Journey, Achievements and Rewards. Journey shows the current level, next three milestones and a scrollable full milestone list with earned/next/locked states. It also shows up to three real next goals, selected by server progress and availability. The UI never recommends an impossible retired-topic or unavailable-tournament goal. Capped/disabled goals still explain why.

Deep links: `#/progression/achievements`, `#/progression/rewards`, `#/progression/receipts/:sourceId`. Extend the current hash parser, screen routing, browser Back and Telegram back-button handling together. A refreshed link returns to the same section. Invalid or inaccessible receipt links produce an unavailable state with a safe route back to the hub.

### 10.3 Match results and review history

Add an XP card after the score/outcome and before secondary performance detail, keeping rematch/continue actions visible on a small screen. MMR and XP have separate labels and visual groups. Owner-only card states:

| State | Presentation |
| --- | --- |
| Applied | “+87 XP”, progress before/after, topic delta, expandable breakdown |
| New level/unlock | Inline “Level 12 reached” and newest rewards; one optional celebration |
| Pending | “Saving your progress…” with no invented amount; Play again works |
| Unconfirmed | “This result could not be confirmed” and Refresh; do not promise a queued award |
| Ineligible | Human-readable reason; no confetti and no misleading +0 celebration |
| Partly/fully capped | Actual amount, reason and server reset instant |
| Review required | “Progress is being checked”; neutral language, no cheating accusation |
| Unavailable/offline | Keep the last confirmed snapshot and show retry/offline status |

In match history, add an optional compact XP delta/status for progression-era matches. A receipt drawer shows the exact historic version, overall/topic deltas, bonuses and any correction. Pre-launch/legacy matches say “Before progression started,” not zero earned XP. The answer review remains usable without an XP fetch succeeding.

Level-up animation: under 1.5 seconds, skippable, no blocking acknowledgement. Combine multiple unlocks into one card. Queue celebrations while a question, reveal, match introduction, tournament readiness overlay, rematch handshake or answer review needs attention. Opening a reward details sheet cancels the optional auto-queue just as answer review does; an inline XP animation alone does not change matchmaking timing. A deferred celebration is available from the hub/inbox later.

### 10.4 Topic detail and topic lists

On each playable topic detail, add “Your topic progress” beside/below the existing record, with topic level, XP bar, next earned topic title, and Browse milestones. Keep Rating visibly separate. Topic progress uses actual credited questions, including practice; followed status and competitive rating do not define it.

Parent topic pages show a child summary and link to the individual tracks. Mixed tournament results list actual topic deltas; collapse long lists after three entries. Profile Topics can toggle between Followed and Progress, sort by recent activity/level/name, and include archived topics under an explicit filter.

Topic tiles may show one small level chip after data is available. Load these in one batch. Do not crowd topic titles or add a separate bar to every small card. A never-played topic uses “Start your progress,” and a retired topic preserves its records with no stale Play action.

### 10.5 Achievement collection and detail

Use a responsive grid, two columns on typical phones where text fits and three/four on larger layouts. Group tiered achievements into ten families; show the next tier and earned tier count. Filters: All, Earned, In progress and category. Search uses localized names. Display correct counts such as “8 of 30 awards earned,” excluding retired/unavailable definitions according to a documented catalogue count.

Each card shows icon, name, requirement, progress and locked/earned state. The detail sheet shows all tiers, exact mode/qualification requirements, reward preview and earned date. The owner can feature/unfeature an earned achievement; observers can inspect only permitted records. An unavailable future requirement explains availability instead of encouraging a broken action. No fabricated rarity percentages or “top 1%” labels.

### 10.6 Reward collection and identity editor

Tabs for Titles, Frames and Covers, with Owned/All filters. Locked items state their exact requirement; owned items expose Equip; the active item says Equipped. Preview renders the actual name/avatar against light and dark product surfaces, including a long topic title. Save selects all fields atomically and retains edits if the request fails.

Include Remove title, Default frame and Default cover. Earned catalogue items are curated IDs; do not accept uploaded HTML, arbitrary CSS or an external URL as a reward payload. A failed image falls back to the default asset while ownership remains intact.

The showcase editor has three ordered slots with accessible Move left/right controls; dragging is optional. Empty slots are supported. If a selected entitlement is later revoked, replace only that selection with the default and explain the change through the owner's receipt/inbox.

### 10.7 Public profiles and compact identity

Public profile headers show privacy-permitted level, equipped title and profile cosmetics. Featured badges appear beneath identity; a collection link appears only if the viewer can access that collection. Private sections show a neutral visibility message, not zero statistics. Friend-only detailed statistics keep their existing access checks.

People and leaderboard rows can add a level chip and one title line without changing ranking order. Match introduction can show a small title under the name if the layout permits. Do not add overlays to the question area or change the live scoreboard's rank/timer signals. Chat messages and bracket cells remain compact; opening a profile reveals the full progression identity.

### 10.8 Notifications and settings

Milestones/achievements enter the existing Activity inbox as grouped reward events with working deep links. The record stores translation keys and parameters so a later language switch still renders correctly. Socket hints and persistent inbox records have separate delivery semantics.

Add “Progression celebrations” and “Achievement notifications” under existing settings, separate from sound, haptics and general reduced motion. Muting these changes presentation/delivery only. Reward ownership and account progression continue normally. External Telegram/push milestone messages are off at launch; an in-app unlock must not start messaging another service automatically.

## 11. Accessibility, localization and assets

Support 320px through desktop widths, short landscape screens, safe-area insets, browser zoom/text enlargement and Telegram's viewport changes. Owner controls remain reachable with large text, an on-screen keyboard and long English/Uzbek topic names. Use the existing dialog/focus utilities and motion preference hooks.

Meet the relevant WCAG 2.2 AA criteria: semantic progress values/text, readable contrast, visible focus, keyboard controls, meaningful image alternatives and state announcements. The product target is 44px touch controls where practical, stricter than the minimum-size criterion in some cases. Do not convey locked/earned/capped status by color alone. Do not repeatedly announce animated XP ticks; announce the final delta and unlock once. Validate against the official [WCAG 2.2 recommendations](https://www.w3.org/TR/WCAG22/), without claiming certification from automated checks alone.

Reduced motion replaces bar bursts/confetti with an instant value change and a static reward card. Reward sounds respect existing mute controls, do not replace gameplay audio and never autoplay during a live question. Keep the normal victory presentation from being duplicated by another fullscreen celebration.

EN/UZ strings cover titles, topic interpolation, plural forms, requirements, caps, termination reasons, privacy, pending/retry states, administration and notification destinations. Use `Intl.NumberFormat`/locale dates and semantic message parameters. Avoid concatenating translated fragments. Review Uzbek title phrasing and grammar in the final interface, not just the JSON file.

Asset deliverables: ten achievement-family icon designs with clear tier treatments, four earned profile frames, three profile covers, neutral locked/default states and a static level icon. Existing icon primitives/SVG are sufficient for icons and frames; covers can use the established artwork style. New raster generation is an implementation task only if needed. Icons must remain distinct at 24px and readable at 64px; all assets have local ownership/provenance records and stable catalogue IDs.

Initial asset budgets: progression route-specific code at most 50KB gzip incremental; icon/frame assets at most 150KB compressed together; each cover at most 200KB with responsive delivery. Lazy-load full collections and covers. These are target budgets to measure, not current measurements.

## 12. Administration and support

Add a Progression area to the existing admin application using its React Query/Zod domain pattern and capability checks. A frontend-hidden button is not authorization: every admin RPC checks the server capability and records the acting admin.

| Admin screen | Required behavior |
| --- | --- |
| Overview | Enabled epoch/version, eligible players, awarded XP by mode, pending/review backlog, oldest pending age, failures and recent correction counts |
| Rules and catalogue | Draft/edit supported numeric settings and copy; preview XP examples, level pacing and rewards; validate; publish a new immutable version with an activation time |
| Player progression | Search existing user; totals/topics/selected items; paginated receipts and sources; explanation of each grant/limit; no need for raw SQL |
| Reward catalogue | EN/UZ text, curated asset IDs, level/achievement requirement and active/retired status; ownership-impact preview before retiring an item |
| Recovery queue | Source status, safe error class, attempts, next retry and blocking predecessor; Retry and audited terminal resolution |
| Corrections | Select the affected source/award, preview total/topic/counter/unlock impact, record reason and submit an idempotent correction |
| Diagnostics | Snapshot/ledger mismatches, missing source/receipt links, unsupported versions, runner heartbeat and scoped reconciliation jobs |

Capabilities: `progression.view` for diagnostics/player inspection; `progression.configure` for draft/publication and flags; `progression.correct` for grants/revocations; `progression.reconcile` for recovery jobs. Configuration/correction/rebuild execution are super-admin-only initially; regular admins get view access. Add these consistently to server capability lists, client types, route metadata and audit displays.

Admin RPCs: `admin_progression_overview`, `admin_progression_player`, `admin_progression_sources`, `admin_progression_draft_save`, `admin_progression_preview`, `admin_progression_publish`, `admin_progression_retry`, `admin_progression_correct` and `admin_progression_reconcile`. List/preview methods are read-only; mutations use unique request IDs and expected revisions. Large previews/rebuilds become bounded jobs with status and cancellation before commit.

Publishing validates integer ranges, strictly increasing level thresholds, nonnegative rates, supported mode filters, valid EN/UZ entries, reachable milestones, unique IDs and present asset files. Rules are an allowlisted schema, not editable executable JavaScript/SQL. A new evaluator requires a code deployment; admin cannot invent an unsupported predicate.

Award-rate changes affect matches created after activation. Catalogue definitions retain stable identity and immutable requirement versions. Already owned rewards are not silently removed when text is corrected or a new catalogue is published. Level thresholds are fixed for the epoch; future level expansion can append thresholds. Do not raise existing thresholds and unexpectedly demote players.

New achievements must declare either `from_activation` or an audited `verified_history` reconciliation policy. Existing saved counters may not satisfy a newly added requirement unless their evidence matches its exact predicate. Reconciliation is idempotent and does not emit a flood of historical celebrations.

### Correction rules

Corrections never overwrite ledger history or accept a bare “set XP” without provenance. Normal support resolution references a source and creates a signed compensating source. An exceptional positive grant requires a reason, an explicit overall/topic allocation and a capped amount. Grants do not automatically fabricate correct-answer/win counters.

Default invalidation subtracts the originally credited XP and invalidates the corresponding factual credit. It does not retroactively redistribute historical daily budgets or turn previously capped questions into new rewards. Rebuild achievement eligibility from still-valid credited evidence, preserve the original normal-allocation decisions, and apply the correction in recorded order. This makes a replay reproduce the same history. A separate, explicitly previewed correction is required to compensate a player for previously missed credit.

Recompute affected levels/achievements/title ownership. Cosmetic ownership survives if another valid grant supports it. Revoke an invalid equip only when no valid grant remains. Ordinary losses, season changes and inactivity cannot demote XP; only an audited correction can reduce it. Notify the owner with a neutral explanation and a receipt link. Never show the staff member's private notes to other players.

Corrections affecting many sources use a shadow rebuild for the account, compare expected revisions, then commit the complete new projection/correction receipt under the account lock. If new play arrived, rerun or apply the additional sources before commit; do not hold a database transaction open while a UI awaits confirmation. All mutation screens show the concrete impact and use existing admin destructive-action conventions as product controls.

## 13. Abuse resistance and privacy

The server owns answer acceptance, match outcome, question identity, time, eligibility and all arithmetic. Client local storage, animations, request parameters and profile metadata have no authority over XP or unlocks. SQL is parameterized; admin catalogue content is rendered as text/allowlisted assets.

Built-in controls are fresh-item deduplication, logical game identity, server-side answer validity, mode multipliers, per-opponent competitive limits, per-day ceilings, no social-action farming rewards and separate human/bot achievements. Share these product rules where needed so legitimate users understand their receipts.

Observe unusual answer patterns, repeated opponent concentration and implausible activity volume through aggregate diagnostics. A shared school network, fast correct answers or a single anomaly is not by itself proof of abuse. Network/device signals do not automatically deny progression. If a source needs review, preserve the evidence and pending status; staff can allow or correct it with an audit trail. Never disclose detection details in public profiles.

Account bans stop new progression application and hide public identity under existing rules; sources are retained for resolution. A ban decision must explicitly choose whether pending sources are held or invalidated. Account linking must preserve one canonical user ID. If a future account merge combines two IDs, union source ownership and item windows, deduplicate grants, and reconcile caps through an explicit migration; do not add two snapshots blindly.

Deletion removes user-owned progression sources, item history, receipts, selections and personal delivery records according to the account-deletion flow. Extend account export with progression totals, awards and selections. Global catalogues and anonymized aggregate operational metrics can remain; logs must not retain question answers or identity fields unnecessarily. Other players' receipts must not expose a deleted opponent's personal details.

## 14. Observability and performance

These are launch acceptance targets to validate on the actual intended host, not claims that the feature already meets them:

| Signal | Initial target / response |
| --- | --- |
| Award integrity | Zero duplicate ledger grants; zero unexplained snapshot/ledger mismatches |
| Capture latency | p95 under 50ms and p99 under 150ms for the new database capture work at the rehearsal load |
| Immediate award application | p95 under 100ms; bounded timeout falls back to the durable queue |
| End-to-end award visibility | p95 within 2 seconds, p99 within 30 seconds while dependencies are healthy |
| Recovery | Oldest pending under 60 seconds in healthy operation; alert if over 2 minutes for 5 minutes or any source enters operator review |
| Owner/public read RPCs | p95 server duration under 200ms at the validated load; bounded query count independent of page length |
| Runner health | Heartbeat every loop; alert if absent for more than 60 seconds |
| Match impact | No missed match ticks or material answer/reveal latency regression attributable to progression; investigate over 10% regression from the same-load baseline |

Measure `captured`, `applied`, `ineligible`, `pending`, `retry`, `review_required`, `corrected`, `duplicate_source`, `source_hash_conflict` and `snapshot_mismatch`, plus capture/apply/read durations, queue age and outbox lag. Use low-cardinality tags such as mode/version/reason; user and match IDs belong in controlled diagnostic records, not metric labels.

Product metrics: XP distribution by mode and session length, time to levels 2/5/10, percentage reaching the first reward, equipment/showcase usage, practice contribution, cap frequency and reason, topic breadth and completed-match rates. Server events establish earning; optional UI events establish whether a celebration/collection was viewed. Do not infer engagement from fake online counts or treat these metrics as proof of learning gains.

Before changing economy values, compare accuracy/session-length/mode cohorts so short questions or a particular content format do not dominate unintentionally. Avoid competitive XP rankings at launch; volume alone should not become a second measure of skill.

Index and bound every hot query. Batch source/archive insertion per match; keep full question text in the archive, not copied into every ledger line. Do not read every achievement definition for every answer; evaluate affected families once per completed source. Do not hold a lock while sending notifications or calling another service. Snapshot rebuilds operate in bounded pages outside ordinary profile reads.

Capacity planning records measured bytes per participant source, question fact, ledger grant, receipt and index. As an illustrative envelope, 100,000 participant completions/day at 5KiB combined per completion is roughly 0.5GB/day before backups and extra indexes; longer sessions can be much larger. Measure the actual schema before selecting retention/partitioning. Back up the new tables with the same restore verification as the main application; add partitions only when measured growth justifies the operational cost.

## 15. Verification matrix

Write meaningful behavioral and real-database tests, not only mocked SQL assertions or formula copies. Existing default suites remain required because this work touches shared match/profile/notification behavior.

| Area | Required cases |
| --- | --- |
| Arithmetic | Every worked example; thresholds just below/at/above; multi-level leap; caps and partial grants; negative correction bounds; max-level accumulation; integer overflow |
| Modes | Ranked, challenge, practice, bot, tournament human/bot combinations; win/loss/draw; spectators; short and long configured matches |
| Answers | Correct, incorrect, timeout, duplicate submission, same item twice in a match, cross-topic alias, first accepted occurrence, option order and content revision |
| Eligibility | 80% completion boundary; N of 3/7/30; forfeit/surrender beneficiary vs departing player; cancellation; no-show/bye; missing content identity |
| Time | UTC midnight, local display, 24-hour freshness boundary, multi-day processing delay, clock skew rejection, late capture after a newer source, daily bonus once |
| Durable capture | Archive/source commit together; database error; retry with same facts; response lost after commit; conflicting source hash; zero-question terminal receipt |
| Atomic award | Failure at each write stage leaves no partial ledger/unlock/entitlement; two connections apply the same source; multiple sources for one account; independent accounts continue |
| Recovery | Restart between capture/application/delivery; outbox send failure; source ordering; runner death/restart; poisoned source; unsupported evaluator version; notification replay |
| Achievements | All 30 thresholds; exact mode predicates; unique corrected-item evidence; topic breadth; unreachable topic/tournament state; no recursive XP rewards |
| Tournament identity | Same logical game with two runtime IDs; best-of games vs series; finalization retry; eight-human eligibility; bot-influenced placement; correction after disqualification |
| Visibility | Self, stranger, one-way follow, mutual friend, blocked in either direction, disabled account, private/public toggle, direct deep-link access and cached old permission state |
| Equipment | Owned/unowned/retired items; duplicate badge slots; empty/default choices; stale revision; two-device save; an item with multiple valid grants; revocation fallback |
| Corrections | Idempotent retry; signed overall/topic allocations; no historical cap redistribution; dependent unlock removal; preserved unrelated grants; exact replay of corrected history |
| Client lifecycle | Duplicate/reordered socket hints, stale HTTP response, result receipt behind current total, logout/account switch, foreground refresh, offline/pending/retry, cap reset while screen open |
| Navigation | Deep links, refresh and Back for all hub sections/receipts, inaccessible link, tournament-return flow, auto-queue cancellation when a details sheet opens |
| Presentation | EN/UZ, long names/titles, 320/360/390/768/1280 widths, short landscape, zoom, keyboard, screen reader, reduced motion, missing asset, empty/maximum collections |
| Migration | Empty database, existing database upgrade, older client/new server, restart after new awards, feature flags off, compatible rollback, account export/delete |

The runtime currently permits a configured hard question ceiling of 1,000 in `match-handlers.ts`. Do not silently truncate progression after 30 questions. Source validation follows the actual runtime maximum and uses a bounded facts payload (target at most 1MiB at that ceiling). Receipts aggregate components/topics instead of returning every question decision to the result screen; detailed history remains paginated. Test the maximum source in a focused database fixture and measure its cost separately from ordinary 7/30-question latency targets.

Unit tests cover deterministic eligibility, curve boundaries and catalogue integrity. PostgreSQL integration tests execute the real capture/apply/correction functions with separate connections and forced rollback failures. Golden examples are shared between the admin preview/reference evaluator and PostgreSQL so they cannot quietly disagree about rounding or caps.

Run real Nakama SDK sessions on the dedicated isolated stack: ranked/practice/challenge completion, reconnect, duplicate end notifications, tournament finalization and post-restart receipt recovery. Extend the prior bounded 128-client/two-64-player-event rehearsal to verify ledger counts and XP sums as well as game outcomes. Do not equate that synthetic result with human mobile-network experience or sustained production capacity.

Required repository checks at implementation completion:

```text
npm run check
npm run build
npm run build:admin
npm run test:server
node --test client/tests/*.test.cjs
npm --prefix admin test
new progression PostgreSQL integration suite
new browser progression/visibility/navigation/accessibility suite
isolated Nakama end-to-end and restart/recovery rehearsal
git diff --check
```

Do not run the broad production script blindly: it starts/migrates the default stack. The existing local 7350/5433 services currently belong to another checkout. Use a marked isolated test stack and scoped fixtures, preserve other applications and do not seed/reset the current content database.

## 16. Implementation sequence and file ownership

Each work package includes its tests and finishes against the same API/catalogue contract. Implement the full integrated feature before declaring this plan complete.

| Package | Deliverable | Concrete acceptance checkpoint |
| --- | --- | --- |
| P0 — contract and economy | Checked rules/catalogue fixture, thresholds, all 30 achievement definitions, title/asset manifest, DTOs and simulations | Examples reproduce exactly; every UI reward has a rule, asset and localization key; no unresolved mode semantics |
| P1 — durable backend | Schema, stable identities, capture/apply functions, ledger, counters and runtime integration | One real match produces one durable source and one correct receipt; retries and restarts do not duplicate it |
| P2 — full progression behavior | All modes, topics, achievements, entitlements, logical tournament completion and corrections | Each achievement family and termination mode verified against real PostgreSQL |
| P3 — read/write APIs and sync | Owner/public DTOs, equipment/privacy, private notifications, state stores and catalogue caching | Two accounts/devices observe correct totals, privacy and selections after reconnect |
| P4 — complete player UI | Profile/hub/results/topic/achievement/reward/history views, assets, EN/UZ, navigation and accessibility | Full first-match-to-equipped-title journey works; pending and maximum-level states are reviewable |
| P5 — admin and operations | Rule preview/publication, player receipts, correction/retry tools, independent runner, dashboards and reconciliation | Staff can explain and recover a delayed award through the admin UI without editing SQL |
| P6 — integrated verification | Default suites, real SQL/concurrency tests, browser checks, isolated load/restart and migration/rollback rehearsal | All release invariants below hold; measured performance and remaining limits recorded |
| P7 — controlled release | Hidden schema/backend rollout, shadow validation, cohort activation and ramp | Same coherent feature visible across every supported surface; no orphan awards or stale startup cleanup |

Core new runtime modules should be small and explicit: `server/src/main/progression/{contracts,eligibility,rules,sources,service,rpc,public-identity,admin,recovery}.ts`, plus versioned SQL functions. Keep the SQL award function as the monetary/XP accounting authority; the TypeScript evaluator is a tested preview/reference, not a second write path. If the bundle script needs new modules enumerated, update it and verify the emitted runtime.

Modify shared runtime seams: `main.ts` registration/legacy cleanup, `match-helpers.ts` outcome/capture ordering, `match-handlers.ts` frozen match metadata, `match-review.ts`/`match-history.ts` archive integration, `tournament-advance.ts` progression source emission, profile/identity projections, cron and notification registration, admin capabilities and account lifecycle hooks. Preserve existing MMR, archive, tournament and chat behavior with focused regression tests.

Client additions: `shared/types/progression.ts`, `stores/progressionStore.ts`, `hooks/useProgressionSync.ts`, `components/progression/*` and scoped `styles/progression.css`. Integrate them into `App.tsx`, `useAppNavigation.ts`, profile/public profile, results/history, topic detail, existing notification destinations/settings and both locale files. Reuse existing dialog, portrait, motion and progress primitives where their accessibility contract is sufficient.

Admin additions: `domains/progression/{api,contracts,queries}.ts`, Progression pages/panels and route/capability entries. Use real API fixtures for the rules preview, player inspector, recovery and correction forms. Add the recovery runner as a service in the standalone compose/deployment configuration with its own heartbeat and cadence.

Future agent parallelism, if requested, can use three bounded ownership areas: backend/accounting, player UI/assets, and admin/verification. Establish P0 first so they share one contract; appoint one integration owner for shared files. This planning pass uses no new agents.

## 17. Rollout, rollback and release definition

Separate controls: `progression_ui_enabled`, `progression_capture_enabled`, `progression_apply_enabled`, `progression_notifications_enabled`, active epoch and cohort enrolment. Freeze relevant eligibility/rules at match start. Initial defaults are off. UI visibility is not a substitute for disabling award capture/application.

1. Apply additive migrations, catalogue and compatible runtime with UI/awards hidden. Verify empty/upgrade behavior and confirm ordinary startup no longer alters new achievement data.
2. Run shadow calculations in a separate epoch/projection with no production entitlements or notifications. Compare rules, mode distribution, cap frequency and latency. Shadow balances never get promoted into real player XP.
3. Enable a stable internal/test cohort, then a small real cohort using deterministic enrolment. Complete both a browser and Telegram journey, including pending recovery and privacy. Once a player is enrolled, do not remove their progress because a percentage flag changes.
4. Publish the progression start date and ramp the same integrated release to all accounts after its measured checks pass. No account gets invented retrospective XP from old MMR or incomplete history.
5. Observe queue integrity/latency and first-session rewards over the first 24–72 hours. Economy changes require a new version and apply only to future matches; they do not rewrite old receipts.

Rollback order: mute new progression notifications and hide affected UI; pause award application while retaining committed sources; diagnose and deploy a compatible fix. The rollback artifact must retain the capture shim and recognize the new schema so ongoing promised sources remain durable. An older pre-progression binary is not an automatically safe rollback: it lacks that capture path and includes legacy startup cleanup. Prefer a prepared compatibility build or a controlled capture shutdown with explicit interruption state, then replay committed sources after repair. Never drop the new tables to roll back a visual/runtime problem.

If the issue is erroneous awards rather than presentation, stop application promptly, identify the exact rules/source cohort, preview the correction and rebuild affected projections through audited sources. Do not zero every account. Database restore is an emergency operation coordinated with the whole standalone application, because it can also remove legitimate matches/messages; it is not the normal progression rollback mechanism.

The feature is ready to release only when all of these are demonstrated:

- Every committed eligible completion becomes one terminal receipt, and one source never produces duplicate XP, achievements or rewards.
- Ledger sums reproduce overall/topic totals and the recorded correction policy; repeat processing does not change them.
- Both a winner and an engaged losing/practice player receive their correct learning progress, with no rating changes introduced by XP.
- Titles/cosmetics/featured achievements survive logout, another device, application restart and deployment.
- Blocked/private data remains inaccessible through both normal screens and direct API/deep-link access.
- Staff can inspect, retry and correct an award using the product's own tools with an audit trail.
- Full EN/UZ mobile/browser/Telegram flows and keyboard/reduced-motion behavior pass appropriate checks.
- Recovery, migration, compatible rollback and representative load are rehearsed on an isolated stack; latency/storage measurements and residual risks are written down.

The acceptance evidence belongs in a separate delivery record once implementation exists. This plan does not claim that UI usability, live retention or production reliability has already been measured. Completing it as one release still requires testing the boundaries above; a detailed specification reduces rework but cannot replace those checks.

Planning verification: inspected the referenced runtime/client/admin integration points, checked local document links, verified all listed level thresholds and five numeric earning examples, and counted the catalogue's 30 achievement tiers. The pacing table is a deterministic calculation under its stated assumptions. No application code, live service, database or reward state was changed for this planning request.
