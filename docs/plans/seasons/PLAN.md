# QuizUp season implementation plan

Status: the season and online-final engines, administration automation and tournament-operations integration are [deployed in the October 10 release](../../VPS-DEPLOYMENT-2026-10-10.md), with migrations through 165 verified. This includes simplified setup, automatic theme rotation, atomic season/final scheduling, monthly recurrence, reminders, calendars and setup recovery. See [automation behavior and acceptance](AUTOMATION.md) and [verification evidence](VERIFICATION.md). Live service controls retain their disabled settings; enablement and the first public competition remain explicit administrator actions.

Build a complete, administrator-configured competition: publish clear rules, attribute each eligible match to one season, maintain trustworthy standings, settle the closing boundary, award permanent cosmetics, and preserve the outcome. Extend QuizUp's existing player and admin interfaces and protect the approved match experience.

The initial format is one flagship monthly competition in a selected topic, human ranked play, transparent leaderboard requirements, and participation cosmetics. The simplified workflow offers an optional automatic online final with 32 places by default; the advanced in-person format retains its 100-place default and identity review. Both preserve permanent achievement medals. Duration and supported rules are configurable before publication. The pilot measures participation and match quality before adding simultaneous leagues or a new rating algorithm.

## Plan documents

- [Backend and data contract](BACKEND.md): authority, scoring, lifecycle, storage, APIs, recovery, inventory, compatibility, and resource limits.
- [Player interface and administration](UI-ADMIN.md): screen hierarchy, interaction states, artwork, accessibility, administrator settings, previews, permissions, and change rules.
- [Offline championship contract](CHAMPIONSHIP-CONTRACT.md): frozen cutoff, invitations, attendance, results, honors and prize records.
- [Administration automation](AUTOMATION.md): simplified setup, theme rotation, atomic publication, recurring schedules and recovery.
- [Verification and release](VERIFICATION.md): acceptance cases, regression protection, migration, rollout, rollback, and measurements.

These documents describe one scope. Work packages below are delivery checkpoints, not separately shippable substitutes for a complete season.

## Foundations recorded before implementation

This table records the October 7 starting point and the changes implemented in v2; it is not a description of the current availability of the new code.

| Area | Current implementation | Required extension |
| --- | --- | --- |
| Season availability | `server/src/features/seasons.ts` returns `available: false`; create and end RPCs explicitly reject activation | Versioned lifecycle and functional player/admin contracts before enabling availability |
| Player interface | `SeasonScreen.tsx` and `seasonStore.ts` support dates, own rating, standings, and unavailable/error states | Qualification, nearby standings, reward previews and ownership, settlement, history, and stable refresh |
| Admin interface | `SeasonsPage.tsx` and `domains/seasons` have historical rows and simple date/name contracts | Draft editor, rule validation, publication preview, monitoring, award recovery, and audited corrections |
| Rating | `rating-policy.ts` freezes `legacy-v1` and `fixed-30-v1`; `mmr.ts` commits paired rating effects and receipts | Separate competition context and seasonal ledger; preserve old policies and recovery |
| Completion | `accepted_match_results` captures accepted outcomes for retry | Capture a durable seasonal result in the same acceptance transaction |
| Legacy finalization | Migration 050 freezes unique positions and tier labels, then sets a distribution flag without granting rewards | New finalization and delivery states; no reuse of that flag as proof of an award |
| Ties | Historical read uses equal-rating ranks; legacy finalizer assigns distinct positions by record ID | One shared-rank policy across live standings, final standings, and cosmetic awards |
| Collection | Existing progression rewards and grants are tied to a progression epoch and a bounded catalogue | Permanent seasonal grant origin, merged collection/equip support, and immutable reward definitions |
| Qualification | Tournament history is stored inside current rating records under one season identifier | Separate multi-season facts and a compatible optional tournament adapter |
| Visual system | Current `product-system.css` uses coral chrome, white content, dark type, existing portraits and rank artwork | Continue this system; older dark-surface planning notes do not override current rendered components |

Current supported infrastructure remains PostgreSQL 15 and Nakama 3.21.1. Keep installed React, TypeScript, Zustand, React Query, Zod, and animation versions. Allocate migration numbers at implementation time; do not overwrite migrations 050 or 060–119.

## Product boundaries

One main season can admit matches at a time. It may cover approved globally rated topics or one topic-rated scope; a published season never mixes incomparable scopes. The pilot uses the global scope. Eligibility filters existing ranked queues rather than creating another player pool.

Season rating is its own competition record, seeded from an immutable starting-rating snapshot. Ordinary matchmaking rating, overall XP, topic XP, level, streaks, friends, saved challenges, and existing cosmetics keep their current behavior. The player sees explicitly labelled season rating when it differs from ordinary ranked rating.

Launch includes automatic participation, qualification, current and nearby standings, actual reward previews, permanent outcomes, administrator publication/operations, fair-play review, and complete failure recovery. It also includes the collection integration required to equip the awarded items.

Paid passes, coins, purchased rating boosts, daily/weekly missions, clans, simultaneous regional divisions, a new Elo/Glicko algorithm, and changes to question selection are separate features. The admin exposes only rules that this implementation actually supports.

## Proposed pilot configuration

These are starting product choices, not claims about an industry optimum. Administrators can change supported values in a draft; publishing locks the competition contract.

| Setting | Pilot default | Reason |
| --- | --- | --- |
| Duration | 30 days in new admin drafts | One shared monthly event; existing drafts and shared rating defaults remain unchanged |
| Competition scope | Global rating scope, initially one selected globally available topic | One understandable monthly competition using the existing matchmaking queue |
| Match eligibility | Two-human automatic ranked matches | Comparable play; saved friend challenges, bots, practice and tournaments keep their existing independent rules |
| Seed policy | Carry the chosen ordinary rating as captured at activation | Preserve prior competitive experience without modifying matchmaking data |
| Seasonal calculation | Versioned fixed adjustment, +30 win, −30 loss, 0 draw; frozen floor and ceiling | Retain a familiar model while measuring whether a more sophisticated model is warranted |
| Seed reset | None in the pilot | No destructive ranked-reset operation is part of rollover |
| Qualification | 20 qualifying games, 5 distinct opponents | Require meaningful season participation; preview attainability against actual activity |
| Participation rewards | Title at 5 qualifying games / 2 opponents, frame at 10 / 3, cover at the leaderboard threshold (20 / 5 by default) | Personal milestones independent of a top-100 invitation; the draft may adjust them |
| Engagement for qualification | Natural completion, at least 3 played questions, both humans submit valid answers on at least 80% of played questions | Reuse the existing tournament qualification concept; score correctness is not required for participation |
| Repeated pair limit | Up to 3 season-rated starts per unordered pair per UTC day; pre-play cancellations release a slot for future matches | Decide eligibility before play; the same cap bounds qualification credit |
| Cosmetic rank rewards | Earned seasonal peak tier, after qualification | Recognize an attained milestone without encouraging players to stop after reaching it |
| Placement rewards | Final shared rank after settlement and review | Champion/top placement is an end-of-season result |
| Minimum field for placement rewards | 10 qualified players | Participation and earned-tier rewards remain available below this threshold; disclose the requirement before play |
| Ties | Equal rating means equal displayed place and equal rank-band cosmetic entitlement | Shared online places and digital cosmetics are unchanged; the live-final cutoff has a separately published deterministic ordering |
| Finalization | Automatic when all evidence is terminal and required reviews are resolved | A countdown alone cannot prove the results are ready |
| Rewards | Automatic permanent grants; equipment remains a player choice | Offline players retain earned items; no fragile claim deadline |
| Offline final | Optional, 100 places by default; verified invitations, RSVP, attendance and published live finishes | Keep the live event selective while digital milestones remain attainable outside the cutoff |
| Presentation | Existing QuizUp typography and coral/white surfaces, compact season identity, actual item art | A coherent extension of the app |

Qualification thresholds and repeat caps need a population preview. If the available pool cannot realistically supply five opponents, revise the draft before publication. Never invent participants, opponents, wins, or historical season results. Synthetic QA accounts, including the owner's visual test account, are excluded from competitive results and product measurements until their competition eligibility is explicitly reviewed.

## Scoring decisions

The season rating starts from an activation snapshot, then changes only through this season's accepted results. It is never rebuilt from the player's current ordinary rating when a page loads. An unrelated tournament bonus, later rating correction, or next-season match therefore cannot rewrite this season's standings.

Supported first-release seed modes are `carry` and `soft`, both scoped to the season record. Soft seeding uses a published integer formula: `base + truncTowardZero((snapshotRating - base) * carryBps / 10000)`, followed by the frozen limits. Pilot values use full carry. The administrator's preview shows before/after examples and projected tier counts. A hard global rating reset is not an option in the season editor.

This first formula measures competition under the existing fixed-adjustment model. It must not be marketed as an English proficiency certification or a calibrated skill estimate. The carry preview must expose known legacy bonus/test-data concerns before the first public competition. Improving ordinary matchmaking/rating is a separate, simulated and versioned change.

Keep `gamesPlayed`, `ratedGames`, and `qualifyingGames` distinct. A legitimate forfeit may change season rating without satisfying natural-completion qualification. A repeated encounter beyond the cap is season-unrated for both players; existing ordinary ranked consequences still apply. Show this distinction before the first question and on results. Once play starts, the encounter consumes its reserved allowance even if it later earns no credit; a pre-play cancellation frees capacity for future encounters only. Monitor deliberate rating lowering and arranged outcomes; a repeat cap alone is not a complete anti-cheat system.

Store a seasonal peak only after a valid seasonal rated result. Copying a high seed must not immediately award an earned-rank cosmetic. Hold competitive rewards until finalization so corrections and disqualification can be resolved consistently.

Rank-band cosmetic rules are exclusive within a reward family; the best eligible band wins. Participation and earned-tier families may stack. A published tie-expansion rule includes everyone tied at a rank cutoff. If a reward has a fixed inventory limit, publication is rejected unless a separately supported tie-resolution policy can fulfill it; the pilot uses unlimited digital cosmetics.

## Lifecycle and time boundaries

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Scheduled: Publish validated revision
    Scheduled --> Active: Activate and capture seeds
    Active --> Settling: Admission cutoff
    Settling --> Finalized: All results and reviews resolved
    Finalized --> Archived: Preserve outcomes
    Draft --> Cancelled
    Scheduled --> Cancelled
    Active --> Cancelled: Audited exceptional cancellation
    Settling --> Cancelled: Audited exceptional cancellation
```

Reward delivery has its own pending/running/complete/review state. A finalized season may be archived and the next season may operate while old grants are being retried. Opening the next season does not delete previous records or require every notification to have been delivered.

Published dates use UTC instants and an IANA display timezone. The eligibility interval is `[actualStartsAt, endsAt)`. The schedule also publishes a bounded match-completion deadline derived from the maximum allowed duration. Runtime overtime and reconnect policies must provide a real finite bound for eligible formats.

For example, a match admitted just before the cutoff remains attached to the old season when it finishes afterward within that bound. A result accepted in time but applied after a database outage still counts. Admission, accepted completion, processing, finalization, and reward timestamps are separate facts.

The next main season is scheduled after the predecessor's result-settlement window. Activation waits if the predecessor still has unresolved competitive evidence; a clear delay state is preferable to an invented final result. Old reward delivery alone does not delay it. An outage at scheduled start does not backdate activation or count matches admitted before activation. The pilot permits up to 15 minutes of activation delay; a longer delay requires an announced reschedule before any admission.

Pausing admissions does not pause already started matches or silently extend dates. Emergency cancellation, a pre-admission reschedule, and a reward correction are distinct audited operations with player-visible consequences, not ordinary form saves. Version one does not support changing an active season's deadline or competitive rules.

## Nonnegotiable invariants

1. Match facts and season membership are server-owned and immutable once admitted.
2. A result applies at most once to each season; both players' seasonal changes commit together.
3. A late old result never updates a new season or replaces its qualification counters.
4. The deadline does not finalize unresolved matches, database retries, or integrity reviews as if they never existed.
5. Standings, self-position, rewards, and final history use the same ranking and eligibility policy.
6. One reward entitlement has one durable grant identity; worker retries and reconnects cannot duplicate it.
7. Permanent seasonal ownership does not depend on the current XP epoch or whether the season is visible.
8. Competitive rules and promised reward versions cannot be silently edited after publication.
9. A cosmetic, leaderboard refresh, or season worker cannot change answer timing or replay match celebrations.
10. Production activation follows verified implementation and a concrete published configuration; planning creates neither.

## Implementation sequence

| Package | Deliverable | Exit evidence |
| --- | --- | --- |
| A Contracts and visual specification | Resolve data contracts, frozen defaults, event semantics, three player wireframes, admin workflow, and source integration map | Every visible state/action maps to an authoritative response; rule simulation has expected examples |
| B Lifecycle and admin drafts | Additive schema, protected operations, drafts/revisions, validate/preview/publish, scheduling, seeds, existing-client fallback | Concurrent publication and deadline tests; admin save/reload/conflict tests |
| C Match capture and standings | Durable admission/result capture, paired seasonal accounting, cap/qualification, indexed live/nearby reads | Replay/race/correction tests; a complete multi-player fixture season without rewards |
| D Closing and permanent rewards | Recoverable settlement/finalization, result revisions, durable grants, merged collection/equip, inbox delivery | Crash at each boundary; retries award once; item survives season and XP-epoch changes |
| E Player and admin journeys | Production components for all states, Home/profile/history links, rewards and rules, monitoring/support tools | EN/UZ browser journeys, small phone/desktop rendering, accessibility and navigation checks |
| F Compatibility and rehearsal | Existing tournament qualification preserved; optional final-season source adapter, old RPC handling, load budgets, restored-database rehearsal | No regression in ranked/practice/saved matches, progression, moderation, and configuration |
| G Controlled pilot | Verified deployment, private fixture season, reviewed public draft, normal-player/device pilot, monitoring | Full lifecycle and award proof before public activation; recorded rollback boundaries |

Build visual fixtures in A so hierarchy is testable early, then use the same components in E. Backend and admin contracts precede live player promises. No deployment, public season publication, notification campaign, or account reset is performed as part of this planning request.

## Deferred extensions and graduation criteria

Add topic leagues, cohorts, weekly events, or additional scoring models only after the main season completes reliably and the active population supports them. A new rating model requires distribution simulations, abuse cases, and a migration policy. Cash/limited-stock rewards require a different fulfillment and tie contract. A battle pass requires its own progression/economy design.

Pilot evaluation tracks eligible participants, qualification rate, distinct-opponent availability, new and returning player retention, ordinary queue times, match completion, disputes, reward latency, and missing/duplicate grants. Compare learning activity and retention with the prior period while acknowledging that a small uncontrolled pilot cannot establish causality. Success is not defined by time spent or match volume alone.

## Supporting sources

The repository is authoritative for current behavior. The following sources support specific design principles, not the proposed numeric defaults:

- [Nakama authoritative leaderboards and expired records](https://heroiclabs.com/docs/nakama/concepts/leaderboards/): server ownership and historical record access. Verify APIs against installed 3.21.1 before using newer documentation examples.
- [Riot season structure](https://support.riotgames.com/en-us/league-of-legends/rewards/ranked-years-seasons-and-end-of-season-rewards): seasonal recognition can coexist with a longer rating journey.
- [Chess.com league eligibility](https://support.chess.com/en/articles/8557462-i-just-won-a-game-why-didn-t-i-get-any-league-trophies): published activity and repeat-opponent limits.
- [PostgreSQL 15 locking](https://www.postgresql.org/docs/15/explicit-locking.html): row locks and consistent lock acquisition for atomic operations.
- [NN/g visual clarity](https://www.nngroup.com/articles/aesthetic-minimalist-design/) and [progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/): useful hierarchy and detail shown where needed.
- [Apple motion guidance](https://developer.apple.com/design/human-interface-guidelines/motion) and [WCAG target sizing](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html): purposeful motion and usable controls. Project control targets are intentionally larger than the WCAG minimum.
