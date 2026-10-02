# Awards and achievement system audit

This audit covers the earning rules, achievement catalogue, cosmetic rewards, artwork, player experience, server accounting, administration, and adjacent reward systems as inspected on 2 October 2026. It prepares a redesign; it does not change the application, earning rules, existing ownership, or production configuration.

The main finding is that the collection has substantially more accounting machinery than visual and reward variety. Thirty achievement tiers share one medal construction, only five achievements unlock an additional cosmetic, and all five additional cosmetics are titles. Better artwork would help, but the reward ladder, unlock presentation, and equipping experience also need attention.

**System boundaries.** Overall XP, topic XP, achievement counters, and cosmetic ownership belong to the progression system. Overall levels stop at 100 and topic levels at 50, while XP can keep accumulating. Competitive rating and tournament competition points are separate quantities. An achievement is an earned milestone with a badge; a reward is an equippable title, avatar frame, or profile cover. There is no purchase price for these progression rewards.

The catalogue contains 30 achievement definitions in 10 families and 21 reward definitions: 10 global titles, four topic title templates, four frames, and three covers. A topic template creates a distinct entitlement for each qualifying topic, so 21 definitions is not a maximum of 21 reward instances per player. Topic identity uses stable UUIDs; deleting and recreating a category key does not transfer old topic XP into the new category.

**Achievement catalogue.** Thresholds below come from the live catalogue, verified against the source catalogue and seed definitions. The names shown are the English family names; most tiers share a base name and the UI adds the threshold to distinguish them.

| Family | Thresholds | What qualifies | Extra reward |
| --- | --- | --- | --- |
| First Steps | 1 | First qualifying achievement session | None |
| Regular Learner | 10, 50, 100, 500 | Qualifying achievement sessions | None |
| Correct Thinking | 50, 250, 1,000, 5,000 | Correct accepted answers eligible for fresh question credit | None |
| Making Time | 7, 30, 100, 365 | Distinct qualifying UTC days, not consecutive days | Consistent Learner title at 30 |
| Curious Explorer | 3, 5, 10, 20 | Topics with at least 660 XP, currently topic level 5 | Across Topics title at 5 |
| First Victory | 1, 10, 50, 250 | Qualifying human wins that also meet achievement-session requirements | Competitor title at 50 |
| Clean Sweep | 1, 10, 50 | Perfect sessions with at least seven questions, all fresh and correct | None |
| Learning From Mistakes | 10, 50, 100 | Distinct previously missed questions corrected at least 24 hours later | Persistent Learner title at 50 |
| Tournament Debut | 1 | Qualifying tournament participation | None |
| Tournament Champion | 1, 5 | Qualifying tournament wins without bot-influenced champion status | Tournament Champion title at 1 |

A qualifying achievement session must finish naturally, plan at least seven questions, have accepted answers for at least 80% of planned questions, contain fresh credited attempts for at least 80%, and include at least one correct answer. This is stricter than merely finishing a game. A qualifying tournament must be progression eligible, have at least eight human participants, and include at least two qualifying achievement sessions against humans for that player. These restrictions are part of the meaning of the award and must remain clear in a redesign.

Correct-answer and corrected-item counters come from eligible fresh question evidence and do not require the full seven-question achievement-session condition. Reaching the XP cap can reduce granted XP to zero while qualifying evidence still advances counters. An achievement unlock itself does not grant a separate XP bonus.

**XP earning.** The authoritative implementation is PostgreSQL, not the client or the TypeScript preview calculator.

| Component | Current rule |
| --- | --- |
| Eligible fresh attempt | 4 XP |
| Correct answer | Additional 8 XP, for 12 total |
| Completion | 2 XP per fresh question, capped at seven questions, maximum 14 |
| Qualifying competitive win | 5 XP |
| Qualifying learning day | 25 XP once per UTC day |
| Secondary modes | Practice, challenges, friend challenges, bots, or a bot opponent use a 0.75 multiplier on question and completion XP, rounded down |
| Overall daily cap | 3,000 XP including the learning-day bonus |
| Secondary daily cap | 1,000 question/completion XP; the learning-day bonus is outside this secondary cap but inside the overall cap |

Question credit uses server-accepted answers and stable item identities, deduplicates repeated items inside a result, and requires at least 24 hours since the same item's last credited attempt. Timeouts and rejected answers do not count as accepted attempts. Natural finishes can earn question credit; the winner can retain eligible question credit on surrender, forfeit, or disconnect. Those abnormal finishes do not qualify for the natural-completion bonuses and achievement sessions. The abandoning loser does not receive that question credit.

An engaged session requires a natural finish, at least three planned questions, and accepted answers for at least 80%. Engaged sessions contribute to daily learning qualification: five fresh attempts and at least one correct answer, accumulated during the UTC day. Competitive win XP additionally requires a ranked or tournament game against a human, an adequately engaged opponent, at least `min(3, plannedQuestions)` fresh attempts, and fewer than three previously credited qualifying wins against that opponent that day. Human-win achievements also require the stricter achievement-session condition.

Only granted question XP enters the corresponding topic balance. Completion, win, and daily bonuses enter overall XP. Allocation follows question order, then completion, win, and learning-day components, so caps can partially grant a component. Receipts retain both requested and granted amounts.

**Level rewards.** There are eight overall reward milestones across 100 levels. These are the entire current overall reward ladder.

| Overall level | Lifetime XP | Reward |
| --- | ---: | --- |
| 2 | 100 | Curious Mind title |
| 5 | 550 | Coral Outline frame |
| 10 | 1,800 | Explorer title and Constellation cover |
| 20 | 6,175 | Dedicated Learner title and Laurel frame |
| 30 | 13,050 | Open Library cover |
| 50 | 34,300 | Knowledge Seeker title and Scholar frame |
| 75 | 74,925 | Night Library cover |
| 100 | 131,175 | Lifelong Learner title and Centennial frame |

Topic levels 5, 15, 30, and 50 unlock topic-specific Explorer, Enthusiast, Veteran, and Trailblazer titles. Their thresholds are 660, 4,410, 15,660, and 41,160 topic XP. Overall milestones become widely spaced in both levels and XP. This is an observed property of the ladder; whether players find the spacing motivating needs user evidence.

**Artwork and presentation.** `AchievementMedal` uses a CSS scalloped edge, circular face, shared SVG engraving, family line icon, and optional Roman numeral. The four tiers mainly change material colors. The ten family icons provide semantic differences, but every achievement keeps the same outer silhouette and construction. Locked styling further reduces the differences. Compact rendering removes the Roman numeral, increasing dependence on small shapes and color.

The four frames are already native SVG. The three covers are previously generated WebP illustrations, with older SVG fallbacks. The inspected WebPs are approximately 85, 127, and 96 KiB. Titles appear as localized text; the reward editor does not give titles individual illustrations. The generic title artwork used on some other surfaces is an `Aa` ornament. Converting more files to SVG would not by itself create distinctive awards.

There is a confirmed tier display defect. Selecting `completed_sessions_50`, the second tier in its family, in the local reward editor produces `progression-medal--tier-1` in both the showcase slot and identity preview. No save RPC was used in this reproduction. Both components omit the tier prop. Journey goal medals and the shared `FeaturedAchievements` helper also omit it; the latter is a code finding rather than an assertion that every screen mounts that helper. The achievement collection/details, owner profile gallery, public collection, and public profile pins explicitly calculate tiers and do not share this particular omission.

**Player experience.** Journey shows overall progress, today's XP and reset, unseen receipts, the next level reward, up to three nearby achievement goals, milestones, and topic progress. The achievement page groups the catalogue into ten families with search and filters. A family card generally represents its next unearned tier, or its highest earned tier if complete. Detail views expose tier requirements, progress, earned dates, linked rewards, and featuring.

The reward editor supports one title, one frame, one cover, and up to three ordered featured achievements. Locked cosmetics can be tried on without becoming saved equipment. Owned selections form a local draft; saving submits all choices together with a revision and idempotency key. Failed and stale saves preserve the draft. There is a default/removal option and an owned-only filter. Topic title instances include the topic name.

After a match, the UI emphasizes XP and level movement. An unlock appears chiefly as a count such as “2 rewards unlocked”; the full receipt lists names with small generic/family icons. It does not currently provide a large individual award reveal with the new artwork and an immediate equip action. This is a presentation limitation, not an accounting failure. Sound priority is level-up, then achievement, then XP gain, deduplicated per receipt. History and full receipt views are silent. Celebration preferences and active-game deferral are respected; inspecting details cancels optional automatic queueing through the existing result-screen integration.

Receipts distinguish applied, ineligible, pending, unconfirmed, disabled, and review-required states. The UI does not manufacture XP while waiting. It retries reads and responds to server notifications. Dismissing/acknowledging a celebration only changes acknowledgement state; it does not grant XP or rewards.

**Privacy and account boundaries.** The server builds a separate public projection. Overall identity visibility depends on the public progression preference and relationship; friends retain visibility under the current rules. Topic progress and achievement collection have private/friends/public controls. Explicitly featured achievements and an equipped topic title can disclose selected accomplishments even when the full collection or topic list is private, and the editor explains this. Blocked or banned relationships/accounts are denied by the server checks. The store clears or invalidates data on logout, account changes, relationship changes, and progression epoch changes. An owner JSON export is available.

**Server lifecycle.** Match creation freezes the relevant progression configuration and question identities. The completion path writes immutable result facts and durable progression sources with the archive. Each player/source is deduplicated by logical identity and ordered by sequence. A conflicting source can require review, and an earlier pending/review source prevents later results from being applied out of order.

Applying a source locks the account and writes question history, daily/opponent counters, overall/topic ledger entries, balances, achievements, entitlement grants, the receipt, and delivery work in one database transaction. Repeating application returns the existing result. Ownership grants retain provenance; the same reward can have multiple valid reasons for ownership. Notification code 130 triggers client refresh rather than acting as authority for the grant.

The recovery runner handles interrupted match completion, durable tournament result reports, ordered pending progression, tournament completion sources, and undelivered notifications with bounded work. Delivery uses retryable outbox records. A sent notification is not required for the server award to exist. Review states and runner health are observable rather than silently converted into success.

**Administration and changes.** Admin controls include rollout/capture/application/notification flags, player inspection, receipts, catalogue drafts and publication, scheduling, retries/reconciliation, and audited corrections. Corrections require capability checks, a reason, an expected revision, and a preview hash. Source invalidation can rebuild derived counters, revoke invalid entitlements/achievements, and remove equipment that is no longer owned. Historical daily-cap capacity is not redistributed to other results after a correction.

The current catalogue validator permits bounded numeric rule changes, translations/copy, retirement state, and append-only threshold extensions within its limits. It does not permit arbitrary new reward or achievement definitions, changes to IDs/families/thresholds/reward links, replacement asset paths, reward kinds, or milestone structure through the editor. Adding new collectible types or expanding the reward ladder therefore needs coordinated catalogue, validator, accounting, API, asset-map, and client work. Replacing artwork for an existing stable ID can be much narrower. Art revision and ownership identity should remain separate.

**Other reward systems.** Tournament prizes use a separate distribution path for competition points and legacy obligations such as coins, badges, and advertised MMR bonuses. Human placement, forfeits, bot influence, idempotent payout claims, and retryable finalization are handled there. A tournament achievement in progression is not an entry in the old `user_badges` table. Donation confirmation explicitly disables cosmetic/coin rewards, and seasons are not an available earning system in the current implementation.

The production legacy snapshot found 38 old badge definitions, zero active definitions, zero owned legacy badges, zero tournaments with a badge prize field, and zero pending badge claims. The historical badge pipeline should not be mistaken for a ready second catalogue to expose in the new collection.

**Production evidence.** The inspected active rules, thresholds, achievements, rewards, and milestones match the local catalogue. Capture, application, UI, and notifications are enabled at 100% cohort for the current epoch, which began on 13 September 2026 at 23:42 UTC.

| Observation at inspection | Count |
| --- | ---: |
| Progression accounts | 41 |
| Applied sources | 475 |
| Ineligible sources | 270 |
| Pending or review-required sources | 0 |
| Delivered outbox entries | 745 |
| Pending outbox entries | 0 |
| Accounts with any equipped title | 0 |
| Accounts with any equipped frame | 0 |
| Accounts with any equipped cover | 0 |
| Accounts using a featured showcase | 0 |

Ownership exists: 37 players own Curious Mind, 23 own Coral Outline, 11 own Explorer and Constellation, and one owns Dedicated Learner and Laurel. Therefore the lack of equipment is not explained simply by all rewards being locked. It suggests investigating discovery, desire, preview, and saving. It does not identify which explanation is responsible. This is a point-in-time snapshot of progression accounts, not every registered user or a behavioral experiment.

**Design direction inferred from the audit.** Build ten recognizable achievement families with 30 deliberate tier compositions. Give higher tiers a visible structural evolution such as an expanded emblem, supporting motif, changed silhouette, or distinct central object. Keep a shared material and lighting language without forcing every family into the same coin. Text, criteria, progress, and dates should remain interface text so they can localize and stay readable.

Native SVG suits badges and frames because the same collectible must work at small profile sizes and larger detail sizes. Layered paths, gradients, masks, and restrained filters can provide depth. Generated raster art remains appropriate for illustrated covers and for concept exploration. A bitmap wrapped in an SVG file is still a bitmap; native vector generation or deliberate vector construction is needed for editable geometry. Adobe documents native text-to-vector generation with style references, while the available image-generation workflow here produces raster output. See [Adobe vector generation](https://helpx.adobe.com/ca/illustrator/desktop/use-generative-ai/generate-scenes-subjects-and-icons.html), [MDN gradients](https://developer.mozilla.org/en-US/docs/Web/SVG/Tutorials/SVG_from_scratch/Gradients), and [MDN SVG filters](https://developer.mozilla.org/en-US/docs/Web/SVG/Guides/SVG_filters).

The first implementation prototype should cover one four-tier family across collection, detail, showcase, profile, and an unlock reveal, using its existing IDs. Check 24/32/48-pixel compact uses and 96/160-pixel larger uses before producing the other families. Those sizes are proposed validation targets, not measured performance results. Test reduced motion, English/Uzbek, locked/earned states, image failure, low-end rendering cost, and repeated inline SVG IDs. [SVGO's prefixIds guidance](https://svgo.dev/docs/plugins/prefixIds/) explains ID collision avoidance, and [W3C image guidance](https://www.w3.org/WAI/tutorials/images/) supports keeping meaningful alternatives and treating redundant decorative art appropriately.

Distinct achievement art and understandable progress states align with [Apple's Game Center design guidance](https://developer.apple.com/design/human-interface-guidelines/game-center). Apple's asset dimensions are platform-specific and are not requirements for this web app. [Duolingo's account of its tab redesign](https://blog.duolingo.com/core-tabs-redesign/) is useful for testing a coherent visual language across actual screens and devices. These sources support design principles; they do not demonstrate that a particular new reward ladder will improve this app's retention.

**Verification and limits.** The audit inspected source, SQL, existing contract documentation, assets, read-only production aggregates, and actual browser rendering through the existing deterministic local fixture. Journey, achievements, and rewards were checked at widths 390 and 1280 with no page errors or document horizontal overflow. Covers and frames were visually inspected. The tier defect was reproduced in the browser. All 20 existing client progression presentation/store tests passed. No complete backend integration suite, full production user journey, formal accessibility audit, or rendering-performance benchmark was run for this research task. Screenshots use fixture users and are not production account screenshots.

Primary implementation references: [catalogue](../../../server/src/main/progression/catalogue.ts), [SQL evaluator and corrections](../../../server/migrations/062_progression_functions.sql), [sources](../../../server/src/main/progression/sources.ts), [RPCs and public projection](../../../server/src/main/progression/rpc.ts), [recovery](../../../server/src/main/progression/recovery.ts), [admin](../../../server/src/main/progression/admin.ts), [medal rendering](../../../client/src/components/progression/ProgressionUI.tsx), [collection](../../../client/src/components/progression/ProgressionAchievements.tsx), [reward editor](../../../client/src/components/progression/ProgressionRewards.tsx), [receipts](../../../client/src/components/progression/ProgressionReceipt.tsx), and [store](../../../client/src/stores/progressionStore.ts). Inspection artifacts are in [the research directory](../../../logs/awards-research-20261002/).
