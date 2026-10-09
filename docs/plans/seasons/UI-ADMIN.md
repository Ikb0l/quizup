# Season player interface and administration

Part of the [season implementation plan](PLAN.md). The interfaces are implemented locally; the wireframes below remain design references. Current screenshots and measured checks are linked in [verification](VERIFICATION.md). Use the existing QuizUp component system and genuine server state.

## Player experience

A player should understand four things immediately: which season is running, their own progress, what they can earn next, and how to play a match that counts. Rules, detailed statistics and past results remain easy to reach without dominating that first view.

The competition loop is: play a qualifying ranked match, receive an understandable result, make progress toward qualification or a rank, compare with nearby players, and retain an earned cosmetic and season record. Losing still contributes natural-completion participation when the published engagement rule is met. Do not make participation depend on answering correctly or disguise a rating loss as a reward.

Entry points:

- A compact Home season row shows the current state and the player's next goal. It opens the existing season route; do not add another primary navigation tab.
- The season's primary action opens the existing eligible ranked flow. Preserve the normal topic and matchmaking behavior within the published eligible list.
- A completed eligible match adds a clearly labelled seasonal result beneath the existing outcome. Pending accounting shows "Season progress updating" and refreshes from a durable result identity.
- Profile/Collection shows permanent earned items and past outcomes. A historical season link opens that season explicitly, even after rollover.

Keep ordinary ranked rating, season rating and XP distinct in copy and data. If a match gives ordinary rating but is excluded by the seasonal repeat cap, say so before the first question and again on its result. An excluded or unavailable action must explain its actual reason.

## Information hierarchy and wireframes

Use a compact header, one strong personal-progress area, and four views: Overview, Standings, Rewards and Finals. Keep the main view focused on status, progress, rewards and the next action; longer explanations belong in Rules or expandable details. Rules and History are labelled links. The current oversized outlined season number should yield space to the player's progress and Play action.

The following numbers and names are design fixtures only. Render real API values in production. Rank thresholds and reward names come from the published season definition.

```text
ACTIVE — QUALIFYING
‹  Season 01                                      Rules
21 days remaining · Ends 28 November, 23:00 local

[rank art]  Gold                         Season rating 1420
15 / 20 qualifying games                 4 / 5 opponents
5 games and 1 new opponent to qualify for standings

[                 Play ranked                     ]

Overview                 Standings                 Rewards
Next rank: Platinum                          80 rating away
[------------------- progress ----------------------------]
Participation requirement met · Pending final results
[actual item preview] Season 01 title

How progress counts                               View rules
Past seasons                                      View history
```

```text
ACTIVE — QUALIFIED / STANDINGS
‹  Season 01                                      Rules
[rank art] Gold · 1420 rating                   Place #37
Qualified · Best earned rank: Gold
[                 Play ranked                     ]

Overview                 Standings                 Rewards
Top players                         Near me
Place     Player                                Rating
36        [portrait] Player A                    1450
37        [portrait] You                         1420
37        [portrait] Player B                    1420
39        [portrait] Player C                    1390
Updated 12 seconds ago                         Refresh
```

```text
FINALIZED — OWNER RESULT
‹  Season 01 results                              Rules
[rank art] Gold · Final place #37
Final rating 1420 · Best earned rank Gold
Qualified · 24 qualifying games · 7 opponents

Your rewards
[actual title]   Gold season title                 Owned
[actual frame]   Participation frame               Owned
[                Open Collection                  ]

Final standings                                  View
Season 02 starts 1 December                       View
Results confirmed 29 November · Revision 1
```

Preserve the meaning of "earned" and "owned": before finalization, show "On track" or "Requirement met — pending final results". Only a committed entitlement/grant can become "Award pending"/"Owned".

An unqualified player has a rating and explicit progress, but no misleading official place. The official board filters for qualification before assigning places. The personal panel can show what remains; Near me becomes available after qualification. No zero place, fabricated seed rank or hidden qualification rule.

The leaderboard uses shared places consistently. Use compact portrait rows and the existing self highlight. A small podium is optional only when qualified participants exist and it does not displace the personal goal. Never fill empty places with sample accounts.

## Complete state design

| State | Main content and action |
| --- | --- |
| No published season | Explain that no season is scheduled; retain history and ordinary Play |
| Scheduled | Name, exact local dates, published rules/reward previews and start state; ordinary play does not promise early seasonal credit |
| Activation delayed | Explicit start delay and updated status; do not count down below zero or imply it already started |
| Active, no participation | Explain automatic entry through eligible play, seed policy and qualification; Play ranked |
| Active, qualifying | Show game and opponent requirements separately, current rating and next attainable goal |
| Active, qualified | Own place, rating, earned peak and next goal; top/nearby standings |
| Admissions paused | Last known progress and reason/status time; existing admitted matches continue |
| Progress pending | Keep the accepted match visible; distinguish delayed accounting from zero credit |
| No qualified players yet | Honest empty board and qualification explanation; no invented podium |
| Player under review | Private, neutral status and existing support path; no public evidence or unsupported appeal promise |
| Settling | "Play has ended. Results are being checked." Show provisional progress, pending rewards and last update |
| Finalized, grants pending | Final outcome plus each owed item's delivery state; no claim button or invented completion deadline |
| Finalized, grants complete | Actual owned items, Collection action, final standings and next-season information |
| Not qualified | Honest season summary, fulfilled participation rewards if any, and qualification explanation |
| Cancelled | Notice, cancellation reason suitable for players, retained records, and the published compensation policy if applicable |
| Archived or corrected | Stable historical result and revision/date; visible correction notice when applicable |
| Offline, error or stale response | Preserve loaded content with its timestamp and Retry; first-load error is different from an empty season |

The server returns lifecycle state and time. Local time can animate a countdown, but cannot activate, finalize, grant or select a season. Refresh on visibility/reconnect and after accepted results; background polling stops when the screen is hidden. Avoid per-second network requests.

On pagination or refresh, keep the scroll position and current list until a consistent replacement is ready. Never append rows from a different board snapshot. Cancel or ignore responses from an old user, route, season, tab or request generation. Store keys include user, season and view, and clear private data on logout.

Rules explain eligible modes/topics, dates/timezone, seed and scoring, qualification, repeat caps, forfeits/cancellations, ties, reward requirements, review and delivery. Provide short examples from the same typed rules used by the backend. Details can expand within the page; do not bury the core eligibility rule in a tooltip.

## Visual direction

Continue the rendered coral/white QuizUp system: existing typography, dark readable text, restrained rank metals, current portraits and established buttons. Use `product-system.css` tokens and scoped season styles. Avoid changes to shared arena, reveal, handoff, timer or overlay styles.

Season identity consists of a name, one coherent emblem/motif and actual reward artwork. It should fit the existing app and remain legible at avatar size. Do not generate a new visual style for every widget. Custom season art is optional; the established rank artwork and a well-typeset name are a complete fallback.

The layout should not become a dashboard of interchangeable rounded cards. Group related text with spacing and separators; reserve a stronger surface for the player's current progress and actionable notices. Avoid neon gradients, repeated glass panels, giant empty hero areas, decorative charts, redundant icons, fake activity, and "coming soon" controls presented as functional.

Rewards need real previews: a title shown with a profile name, a frame around an existing portrait, and a cover in its actual crop. Show the requirement and ownership state beside the art. Preview does not equip; Equip remains an explicit Collection action and respects existing selections.

Use motion only for meaningful new information. A newly acknowledged rank/reward receipt can trigger one brief, dismissible celebration. Opening the page, reconnecting or receiving the same record again must not replay it. Respect reduced motion, avoid automatic sound, and keep ordinary updates calm. Season work must not alter the approved sequence of match effects.

## Accessibility, language and navigation

- Support English and Uzbek using existing translation tools. Required public fields need both locales before publication. Never concatenate fragments into a sentence that cannot be translated naturally.
- Target at least 44 CSS pixels for ordinary touch controls and the existing 48-pixel primary action. These are project targets, stronger than the WCAG 2.2 minimum; test actual spacing and hit areas.
- Verify contrast with real text/background combinations, including muted dates, rank metals, disabled controls and focus rings. Color alone must not communicate qualification or rank movement.
- Use semantic headings, labelled controls, a keyboard-operable tab pattern, visible focus, meaningful portrait labels, and proper dialog focus return. Do not make an entire row a button containing another button.
- Announce an important newly completed update politely. Do not stream every countdown tick or reordered row into a screen reader.
- Test 320, 390 and 430-pixel phones, landscape, desktop, large text and reduced motion. Respect safe areas and the existing bottom navigation.
- Format large numbers, plurals and local dates through the locale. Show the exact deadline on demand, including timezone. "Today" and day counts must match server time.
- Preserve back navigation, explicit season IDs, selected tab and scroll where appropriate. Deep links to removed/private data get a truthful fallback.

## Admin workflow

The administrator should be able to run a season without SQL edits or redeploying ordinary rule changes. They cannot invent an unsupported scoring formula, introduce a new reward renderer, or bypass server validation through the editor.

Use the existing admin layout, form controls, tables, dialogs, React Query and Zod conventions. The season list groups current/upcoming seasons above searchable history. Rows show state, scope, dates, participant/qualified totals, outstanding results, reward delivery and required attention. Monitoring metrics are timestamps and counts, not decorative analytics tiles.

The workflow is Create or duplicate → Configure → Validate → Preview → Publish → Monitor → Review settlement → Inspect awards/history. Duplicating copies supported rules and artwork into a new draft; it never copies participants, dates, result receipts or grants.

```text
Season 02 draft                       Saved revision 8
Identity | Schedule | Competition | Ranks | Rewards | Review

[section-specific labelled form]      [player phone preview]
Inline validation                     EN / UZ · Player state

Preview impact
Eligible topics 8 · Supported modes Ranked · Pair cap 3/day
Qualification 20 games / 5 opponents · Reward families 3
Blocking issues 0 · Warnings 2 · Preview generated 14:30

[Save draft]  [Validate and refresh preview]  [Publish…]
```

The preview uses real components and an explicitly labelled fixture persona. Simulation over historical data is labelled an estimate and reports its sample/window; it does not create participants or guarantee next-season turnout. Show whether a preview is stale after editing or a dependency revision changes.

Saving uses a revision check. A conflicting edit preserves unsaved input and provides the current server revision for comparison. A timeout offers status/retry using the same operation identity. Success means the returned persisted revision, not merely that a request was sent.

Publication presents the exact UTC and local dates, scope, scoring/seed policy, qualification, ties, reward previews, exclusions, estimated qualification reach and all unresolved warnings. It records the actor, rule hash and preview revision. Blocking validation cannot be bypassed by checking a box.

## Configuration contract

All ranges below are proposed first-release guardrails. Verify their compatibility with the installed match engine and real participant pool in package A. Numeric limits are validated on the server as well as in the form.

| Group | Draft controls and pilot choice | Validation and post-publication behavior |
| --- | --- | --- |
| Identity | Auto-assigned unique number; localized name/description; library emblem and reward artwork | Enforce bounded strings and plain text; allow spelling/accessibility-description fixes as audited presentation revisions |
| Schedule | UTC start/end with IANA timezone display; 30 days for new admin drafts, supported 7–90 days; predecessor | Reject overlap, past publication, invalid timezone and insufficient settlement gap; reschedule only before any admission |
| Start tolerance | Maximum activation delay, pilot 15 minutes | A greater delay requires an announced reschedule; never start a substantially shortened competition silently |
| Scope/topics | Global or one topic scope; explicit eligible topic IDs | All selected topics must support the scope and ready question format; freeze identities/relevant policy revisions |
| Mode/player eligibility | Two-human automatic ranked; reviewed account exclusions | Pilot has no bot, practice, friend or tournament eligibility switch; new modes need implemented contracts |
| Seed | Carry or soft; base and integer floor/ceiling within supported rating bounds; carry 0–100% | Pilot full carry; show sample outcomes and distribution; no global-reset action |
| Score | Supported formula version; symmetric integer magnitude, proposed 1–100, pilot 30 | Draw zero; floor ≤ base ≤ ceiling; frozen rank/seed compatibility; no arbitrary expressions |
| Qualification | 1–200 natural qualifying games, pilot 20; 1–20 distinct opponents, pilot 5 and never greater than games | Show attainability against actual eligible activity; freeze after publication |
| Engagement | Minimum played questions, pilot 3; both-player answer completion percentage, pilot 80% | Values must be attainable in every selected format; no correctness requirement and no forfeit qualification in v1 |
| Repeat pair cap | 1–10 seasonal starts per unordered pair per UTC day; pilot 3 | Both players share the same decision; document reservations, pre-play cancellation and season-unrated overflow |
| Rank thresholds | Supported ordered ranks, rating thresholds and known art references | Strict monotonic order within supported limits; preview floor/base/high-rating users and boundaries; freeze definitions |
| Participation rewards | Pilot 10 qualifying games / 3 opponents and selected cosmetic | Requirements no higher than corresponding qualification targets; edit only in draft |
| Earned-tier rewards | Highest earned tier after qualification; chosen title/frame/cover per supported family | Snapshot alone earns nothing; best band within a family, compatible families may stack |
| Placement rewards | Shared final rank bands; v1 supports fixed bands only | Include cutoff ties and reject limited-stock promises; percentage bands are a future extension |
| Minimum field | Qualified-player minimum for placement rewards, pilot 10; supported 2–1,000 | Below it, show no placement awards; participation/tier rewards still follow their rules; disclose before play |
| Reward catalogue | Supported cosmetic type, immutable item/version, localized label, validated assets and preview | No coins, cash or paid boosts in v1; cannot remove an item already promised to a published season |
| Settlement | Finite eligible-match duration and review requirements derived from supported formats | Administrator sees the bound; cannot enter a duration that truncates legitimate overtime/reconnect behavior |
| Notices | Supported start/end/result inbox events and existing optional push preferences | Bounded templates/locales; no raw scripts, bulk arbitrary recipient lists or unrestricted cron input |
| Presentation | Approved token variants, small season motif and ordering of supported reward previews | No arbitrary CSS/HTML, inaccessible colors or rearrangement of core status/actions |

Some controls are deliberately choices among supported options. "Admin configurable" means administrators can operate the product reliably; it does not mean that every implementation invariant is a checkbox.

## Validation and dependency changes

Validate dates, rank boundaries, mutually compatible scopes, real question availability, attainment thresholds, reward coverage, duplicate identities, asset accessibility, worker readiness, permissions and schedule conflicts. Freeze a dependency manifest at publication, and recheck it at activation.

General admin screens must show when a topic policy, rank definition or cosmetic is referenced by a published season. Ordinary metadata and safe content corrections can continue. Removing required assets, changing a selected topic's rating scope or altering the competition's scoring rules cannot silently change the published contract. Use an explicit impact check; emergency content retirement pauses affected new admissions and produces a player notice while preserving existing facts. An eligible list cannot silently expand mid-season.

The preview must include a new player, late entrant, barely qualified player, tied cutoff, below-minimum participant field, capped repeat pair, forfeiter, reviewed participant, delayed result, offline reward recipient and archived season. A valid draft is not ready to publish if the promised outcomes cannot be represented by the renderer or awarded by the installed worker.

## Live operations, permissions and audit

Separate capabilities for view, edit drafts, publish/reschedule, pause/resume admissions, review integrity cases, cancel a competition, approve result corrections, retry grants and inspect audit. Map the existing `seasons.view/create/end` permissions deliberately during migration; do not grant all new destructive powers merely because someone could view old seasons.

| Operation | Required behavior |
| --- | --- |
| Pause/resume admissions | Show reason, time and affected scope; existing accepted matches remain accountable; does not move dates |
| Reschedule | Scheduled season with zero admissions only; append a published revision/notice, revalidate predecessor/successor conflicts, preserve old revision |
| Correct presentation | Bounded text/asset repair preserving promised meaning and ownership; audit and version it |
| Review/release/disqualify | Evidence and reason, server permission check, impact preview; no arbitrary edit of a player's rating box |
| Resolve abandoned admission | Evidence-based terminal result or explicit exclusion, visible pending count and audit; do not invent match outcomes |
| Cancel active season | Explicit consequence preview and reason; preserve match facts, ordinary MMR, history and the published cancellation policy |
| Finalize/reconcile | Request the same guarded job used automatically; unresolved evidence remains a blocker, with a direct case/job link |
| Retry award/delivery | Retry by durable identity; no second item, no replay of all completed jobs |
| Correct published outcome | New result revision and entitlement diff; show affected players/items, require correction capability and reason |
| Archive | Preserve results and ownership; remove from current-season prominence only |

An active date extension is outside v1. The editor must not expose an action whose treatment of existing deadlines and successor schedules is undefined. Pre-admission rescheduling and explicit cancellation provide defined recovery paths.

Routine operations use concise consequence dialogs in the product, not repeated generic confirmations. Higher-impact actions show the season name, operation, affected totals and exact changes before submission. The result remains inspectable after navigating away; a running job is not reported as completed.

The operations page shows actual-versus-scheduled start, deadline, captured/pending/reviewed/applied results, oldest pending age, finalization blockers, lease/heartbeat health, grant owed/delivered/revoked totals, outbox delivery, and reconciliation mismatches. Link a count to a filtered bounded list. Distinguish unavailable metrics from a healthy zero.

Participant support shows the season seed, chronological result references, rating changes, qualification facts, entitlement/grant receipts and relevant audit. Restrict private detection evidence. A support operator should explain "why didn't this count?" without modifying the database or disclosing another player's private information.

## Design acceptance

Before wiring every screen, review the three main player states and the admin draft/publish flow using the real shared components. Acceptance is behavioral and visual: the next action is obvious, facts are truthful, rules and ownership are understandable, EN/UZ text fits, and small-screen interactions work.

The [verification plan](VERIFICATION.md) names the lifecycle, accessibility, motion, browser, permissions and regression cases that must pass before release. A polished active-state screenshot alone does not complete this UI.

## Monthly championship implementation

The Finals view reads the optional championship configuration for the selected season. It distinguishes provisional standings from the frozen invitation order, shows only the signed-in player's private invitation status, and uses the candidate revision for accept/decline. A failed refresh preserves the last confirmed state; a first-load failure is distinct from an event that has not been published. The published RSVP deadline remains visible beside its actions. Corrected source standings pause unfinished finals.

Qualifier, Finalist and Champion medals use original silver/gold/coral artwork. They appear on actual earned records and the owner's profile, with links back to the archived Finals view. These are permanent event honors. Equippable titles, frames and covers continue through the season's existing reward and Collection workflow; neither path changes MMR or XP. Medal originals and exact generation prompts are under `output/imagegen/championship-medals/`; deployed transparent WebP assets are shared by client and admin.

The admin Championship workspace adds bilingual event setup, the frozen qualification roster, recorded identity decisions, in-app invitations, attendance, final places, physical prize handover records and activity. Pending reviews reserve capacity. Declines/disqualifications promote the next eligible student before the deadline. Check-in cannot open before the advertised RSVP deadline; opening it closes unanswered invitations and waitlist reservations. Operators review a reasoned action before publication or a participant decision. Published event settings and live results are immutable.

English and Uzbek distinguish numeric rating, rank tier, leaderboard position, board-entry requirements and a live-final invitation. Mobile views use the app's existing coral/charcoal/white hierarchy, compact reward previews, readable progress counts and short labels. Admin styling follows the existing blue workspace; qualification rows become cards on narrow screens. No production event or user draft is published by this implementation.
