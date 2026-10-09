# Match feedback and admin configuration

Date: October 6, 2026. Status: implemented, reviewed, and deployed as `bk-20261006-match-feedback`. Migrations 117–119 are applied in production. See [deployment verification and recovery](../../VPS-DEPLOYMENT-2026-10-06.md).

## Intended experience

Make correct answers, speed, awarded points, and streaks easy to understand during a match. Keep the streak visible between questions and give its milestones a stronger, readable celebration. Configure this presentation from **Admin → Game Settings → Match Feedback**, alongside the existing flow pacing settings.

Implemented answer time, exact point breakdowns, persistent streaks, lead changes, match personal bests, close finishes, animated SVG fire, flying points, and their admin controls. The user’s subsequent visual direction takes precedence over the original fire proposal: fire marks the leader during play and the winner on results; streak milestones burst from the center with oversized counts, a glowing flame, orbiting arcs, expanding rings and sparks. The later request removes the visible answer-summary text block entirely. Base, speed and streak points travel in separate animated packets and increment the total on arrival.

## Findings that inform the change

- The phone-size review measured a streak celebration lasting approximately 0.79 seconds, with approximately 0.31 seconds of steady text. The streak badge disappears during round introductions, and its small fraction-style label is difficult to interpret.
- `MatchUI.tsx` already coordinates reveal feedback and streak milestones. `MatchEffects.tsx` and `revealMotion.ts` already constrain decorative effects to the available reveal budget.
- `LeaderFire.tsx` currently represents the score leader. Its fire does not grow with streak tiers. The final treatment keeps the crown and adds animated SVG fire to the leader/winner, as subsequently requested by the user.
- `server/src/main/match-helpers.ts` already calculates base, speed, and streak points. The answer records and reveal payloads expose the total, but need an additive breakdown field for this presentation.
- Game Settings already provides pacing presets, revision-checked saves, audit logging, and refetch verification. Extend this flow instead of introducing a separate settings endpoint.
- Live matches snapshot pacing at creation. Saved friend challenges also retain pacing. Snapshot feedback configuration at these same boundaries so an admin save does not change a match already underway.

## Player-facing behavior

| Feature | Planned behavior |
| --- | --- |
| Answer summary | No visible text block below the answers. Keep a compact announcement for assistive technology; answer highlights and the scoreboard carry the result visually. |
| Point breakdown | Animate `+100`, a blue lightning `+50`, then a golden flame `+25` into the same counter. Components come from the server and sum to the exact award. |
| Speed recognition | Use a lightning burst with the numeric time for eligible correct answers. The separate speed-point packet follows the base points even when a streak burst has headline priority. |
| Persistent streak | Show a compact flame and `5` beside the player's portrait; expose the full localized description to assistive technology, including round introduction, reading, media preparation, answer submission, and reveal. Update it only from confirmed results. |
| Next milestone | Announce the next achievable target to assistive technology; do not add another visible label. |
| Streak celebration | Burst from the middle with a large count, animated glowing flame, orbiting arcs, shockwaves and sparks, without a text caption. Hold steadily for two seconds by default, then clear before the next question. In landscape, use the center of the question area to keep the scoreboard clear. |
| Flying points | Large earned points rise from the confirmed answer, follow a curved path to the appropriate counter, then trigger its impact burst and count-up. The underlying match state always retains the exact server total. |
| Leader/winner fire | The original textured flame ring is composited in SVG with five independently timed rising wisps, irregular brightness flicker, golden glow and up to nine drifting embers. The result winner retains the aura. Reduced motion keeps a static treatment. |
| Lead change | Show a crown burst and the actual point margin on a confirmed transition from behind or tied to ahead; retain the localized announcement for assistive technology. Ties and solo practice have their own appropriate behavior. |
| Match personal best | Recognize an improved fastest correct answer or longest streak within this match. Establish a baseline first; announce it as a match best to assistive technology and cap burst repetition. |
| Close finish | On a completed competitive result, highlight a positive winning margin within the configured limit. Exclude draws, practice, surrender, and incomplete results. |

Use English and Uzbek localization keys, including plural forms. Target at least 14px for the persistent streak and 20px for the main mobile headline, verified with the actual font and both languages. The summary is available to assistive technology without occupying a visible block. Keep decorative overlays noninteractive and answer targets stationary at 320px.

Default milestones now include 3/5/7/9/10/11/13/15, then every five for longer matches and the final streak of the scoring block. Short formats filter unreachable milestones. This incorporates the requested 11 and 13 celebrations while retaining the existing 10 beat. Support an optional admin-defined list, filtered to the actual scoring-block length. This list controls celebrations, not scoring bonuses. A confirmed wrong answer, timeout, or server scoring reset clears the streak; a new match cannot inherit the previous match's streak. Reconnect restores confirmed state without replaying old celebrations.

## Reveal sequencing and short matches

1. Apply authoritative correctness and exact totals immediately.
2. Launch the large points and their trailing sparks; update the displayed counter as they arrive. Keep the authoritative total and breakdown available to assistive technology.
3. Show at most one main headline. Priority: streak milestone, lead change, match personal best, then speed recognition. The speed-bonus packet can still follow the base points while a streak is selected.
4. Settle into the compact flame-and-count streak badge; no residual text block.

The default celebration hold is 2000ms. For an earned milestone the live server reserves at least hold + 900ms; ordinary correct answers with point trails reserve at least 1300ms. This fixes fast 120–700ms presets silently skipping effects. Wrong/zero awards and disabled effects retain the base pacing. Admin previews use the same resolver. A numeric burst can play with at least 650ms remaining: its lead-in is capped at 420ms (18% of a shorter window), with 180ms entrance and exit. Shorter windows reduce the steady hold instead of suppressing the 3/5/7 milestone entirely. Clients use the authoritative reveal deadline. Saved challenges wait through the same earned beat before requesting the next question, which keeps answer time intact. Under 650ms, skip the central burst; under 420ms, update the counter immediately instead of flying points.

The summary remains screen-reader accessible across the next introduction/question until submission. The only persistent visual feedback is the confirmed score, answer state and compact streak badge. Reduced motion keeps those facts without playing the bursts.

Cancel pending visual work on phase interruption, route changes, unmount, and hidden tabs. Deduplicate by match, scoring block, question, player, and event type. Resume factual state without replaying expired effects. Reduced motion uses exact scores, accessible announcements and static tier indicators; disabled effects do not remove enabled factual feedback.

## Admin controls

Put a compact preset selector and live preview at the top of a dedicated Match Feedback section. Keep detailed controls in expandable groups. Changing a preset updates the draft; only the existing Save action persists it. Show “Custom” after an individual value differs from its preset.

| Group | Controls and initial proposal |
| --- | --- |
| Presets | **Subtle**, **Balanced**, **Energetic**. Balanced is the proposed default. All retain readable data; presets vary decorative intensity and supplementary announcements. |
| Feature switches | Answer time, speed labels, point breakdown, persistent streak badge, next-milestone hint, streak celebrations, portrait fire, lead changes, match personal bests, and close finishes. Each can be enabled independently, subject to the dependencies below. |
| Readability | Headline hold: 1200–3000ms, default 2000ms. Display the actual hold allowed by the selected pacing; short reveals shorten the numeric burst. |
| Speed labels | Lightning and Fast thresholds as percentages of the actual answer window; proposed defaults 15% and 30%. Require `0 < lightning < fast <= 100`. These thresholds change recognition labels only. |
| Streak milestones | Format-aware automatic mode by default; optional sorted, unique positive integer list, bounded by the supported match length. Preview unreachable milestones for the chosen format. |
| Visual intensity | Off, subtle, standard, strong; standard by default. Separate switches for milestone bursts, point trails, and fire embers. Leader/winner fire uses independently animated textured wisps in SVG; the intensity setting caps glow and particles. |
| Announcements | Lead-change switch; match-best switch and headline cap of 1–3 per match, default 1; secondary-headline cooldown of 0–3 completed questions, default 1; close-finish switch and maximum winning margin of 1–500 points, default 25. Streak milestones bypass the secondary-headline cooldown. |
| Sound | Feedback sound switch and gain from 0–100%. Use the existing imported quiz audio and sound routing. Streak tiers use the existing rising-rate streak cue; point arrivals use quieter XP cues at ascending rates in a separate sound group. Admin preview explicitly auditions the same primary and arrival cues. Player mute and volume preferences remain authoritative. |
| Mode scope | Global settings with optional overrides for ranked, practice, tournament, and friend play. Friend play covers live and saved challenges. Default every mode to inherit; expose resolved values clearly. |

The proposed preset bundles are concrete starting values, subject to measured visual tuning during implementation:

| Setting | Subtle | Balanced | Energetic |
| --- | --- | --- | --- |
| Answer time, speed labels, breakdown, streak badge, next target | On | On | On |
| Streak celebrations / headline hold | On / 2000ms | On / 2000ms | On / 2400ms |
| Fire / visual intensity | On / subtle | On / standard | On / strong |
| Milestone bursts / point trails / embers | Off / off / off | On / on / on | On / on / on |
| Lead-change headlines / match-best headlines / close finishes | Off / off / on | On / off / on | On / on / on |
| Feedback sound / gain | On / 75% | On / 100% | On / 100% |

All presets use automatic milestones, the same 15%/30% speed-label thresholds, a one-question secondary-headline cooldown, one match-best headline per match, and a 25-point close-finish limit. Mode overrides inherit by default. Sound gain multiplies the player's existing volume preference. Balanced is the fallback for missing legacy settings and keeps the existing sound mix at 100%. No audio assets were replaced. The score-arrival cue reuses the decoded XP sound at 24% catalogue gain, respecting policy gain and player volume/mute. It does not stop the answer or streak cue and is cancelled on interruption.

Dependencies: the next-milestone hint requires the streak badge; the ember switch requires portrait fire. Disabling a parent makes the dependent control inactive while preserving its draft value. The visual intensity Off setting disables decorative motion but preserves scores, the streak badge and accessible announcements. User reduced-motion, mute, and device performance limits take precedence over admin decoration settings.

The preview must exercise the actual match presentation components with isolated fixture data and the normalized draft policy, without gameplay or settings mutations. Include phone/desktop sizes, correct/wrong/timeout, streak tiers, lead change, personal best, and close finish. Switch between representative question counts and actual resolved pacing profiles; show full and compact behavior, reduced motion, and disabled effects. Preview audio starts only after an explicit audition action. Do not build a separate imitation that can drift from the real match UI.

Keep existing Save, Reset/discard, loading, error, and conflict behavior. Include the feedback policy in the current revision-checked atomic save and audit record. A failed save or stale revision must preserve the draft and must not report success. A successful save must be verified by the existing refetch. Explain that saved changes apply to newly created matches/challenges.

## Data and implementation design

### Settings contract

Add a versioned `matchFeedback` policy to the Game Settings RPC contract, persisted as a structured `match_feedback` configuration value through `apply_game_settings_revision`. Use a global profile plus sparse mode overrides, and use the shared resolver to display inherited values in the admin UI. Validate every field and cross-field invariant on the server as well as in the admin form. Reject invalid saves; use bounded conservative defaults when reading missing or incompatible legacy configuration.

Keep feedback configuration separate from `flowPacingProfiles`, while resolving them together for preview and match creation. Existing flow presets continue to own countdown, reading, round introduction, and reveal duration. Presentation settings do not change score weights, answer deadlines, ranked rules, or opponent-answer visibility.

Extract the admin section and normalization/form helpers under `admin/src/domains/gameSettings/`, following the existing `RankedConductSettings.tsx` pattern. Extend `contracts.ts`, `api.ts`, and `GameSettingsPage.tsx` rather than expanding the page with all presentation logic.

### Match snapshot and result contract

Store a resolved feedback policy and its version/revision on newly created live matches and saved challenges. Deliver that snapshot through start, question/reveal, reconnect, and saved-challenge session payloads as appropriate. All participants in a saved challenge use the policy captured when that challenge was created. Legacy matches/challenges use a documented compatible fallback without retroactively rewriting their records.

Add optional `scoreBreakdown: { base, speed, streak, total }` to recorded answer awards and exposed results. Populate it at the authoritative scoring point, including any separate saved-challenge scoring path. Preserve it for reconnect, review, and replayed requests. Audit bot, timeout, and invalid-answer paths as well as ordinary correct answers. Every newly produced breakdown must agree with the actual awarded total; zero-award answers have zero components. Do not reconstruct historical components from current constants or the client's remaining timer. For old results without a breakdown, show the existing awarded total and omit component details.

Use authoritative `timeMs` and the actual answer-window duration to classify speed. Reading/media preparation time must not count toward that window. Do not show speed recognition or correctness before the result is revealed, or for timeout, invalid, or incorrect answers. Preserve the existing saved-challenge restrictions on opponent information.

### Client presentation

Extend match types and normalization in `gameStore.ts` and the shared protocol definitions; hydrate confirmed feedback state for live and saved sessions. Derive persistent streak state independently of the mounted reveal scene. Keep match identity and scoring-block boundaries explicit.

Extract a small feedback event selector and timing planner from `MatchUI.tsx`. Use these with `MatchEffects.tsx`, `revealMotion.ts`, and `streakMilestones.ts` so all modes follow one set of precedence, deduplication, timing, and fallback rules. Render the same animated SVG fire in gameplay and the admin preview; derive portrait fire and the crown from the current score leader, and result fire from the confirmed winner.

Use existing CSS/Web Animations and artwork where appropriate. Limit particle counts and use transform/opacity animation; avoid continuous layout work or a new animation dependency. Measure mobile performance before retaining the strong preset.

## Implementation order

1. **Policy and award contract:** server validation, persistence/audit/revision integration, authoritative breakdowns, match/challenge snapshots, additive protocol types, and legacy fallbacks.
2. **Readable core experience:** confirmed answer summary, exact breakdown, persistent streak, next-milestone hint, and the full/compact timing planner.
3. **Visual treatment:** tiered portrait fire, milestone surge, point motion, headline coordination, sound routing, and reduced-motion behavior.
4. **Admin experience:** presets, advanced controls, mode inheritance, resolved pacing information, real-component draft preview, and save/reset/conflict handling. The first delivery is complete only when these controls govern the core experience.
5. **Supplementary recognition:** lead changes, match bests, and close finishes with their corresponding admin controls and repetition limits.
6. **Verification and tuning:** exercise all match modes and mobile layouts, tune preset values from measured readability/performance, and document the resulting behavior.

## Acceptance and verification

- Streak text remains present and correct across every normal phase transition, reconnect, and saved-challenge resume. Wrong answers, timeouts, overtime resets, and new matches reset it according to server state.
- Every displayed breakdown matches the award and score delta. Legacy results remain usable without invented components. Speed classification is tested at threshold boundaries and across different answer windows.
- Full headlines have the configured steady hold when there is room; late/short packets fit the remaining budget or skip expired motion. Earned live milestones reserve their beat on the server. No animation delays a question, obstructs an answer, or repeats on duplicate events.
- Every admin field survives save/refetch and affects a newly created match. Existing matches retain their snapshot. Invalid settings, stale revisions, rejected mutations, inheritance, preset changes, and reset behavior have focused regression coverage.
- Test live ranked, practice, tournament, live friend, and saved friend sessions, including solo behavior and hidden opponent data. Use existing fixtures/harnesses plus appropriate live local smoke checks.
- Check English/Uzbek at 320px, 390px, and desktop widths, long names/text, keyboard access, reduced motion, mute, hidden-tab return, and low-effect mode. Measure headline hold and streak visibility in the browser; inspect mobile animation traces and layout stability.
- Run affected server, admin, and client regression suites plus root `npm run check` and `npm run build`. Add tests for state transitions, data correctness, and settings round trips; visual tuning itself needs browser inspection rather than tests that copy CSS values.

## Verification record

- Server suite: 708 passed; 67 environment-dependent integration tests were skipped by the general run. The affected PostgreSQL tests were run separately: all eight passed, including full-form atomic saves, audit records, stale revisions, retry receipts, saved-answer score bands and zero awards.
- Client state/recognition: 66 tests passed. Browser gameplay, responsive layouts, effects, result screens, and sequence regressions passed, including 28 focused effect/preview/saved-challenge checks for 3/5/7/11/13/15 bursts, separate score deposits, leader transfer, winner aura, two-second hold, cancellation and persistent streaks.
- Admin: 38 settings tests passed. The actual local admin was also checked at desktop, 390px and 320px, including shared SVG/score previews, inheritance, reduced motion and explicit sound audition.
- Existing audio regression: all 31 existing browser checks plus the new score-arrival audio check passed, covering supplied answer/streak/result/achievement sounds, mute, deduplication and lifecycle behavior.
- Strong preset browser sample: headless Chromium at 390×844, 258 frames, median 16.7ms and p95 16.7ms; no long tasks and no layout shifts. This is a local browser measurement, not a claim about physical low-end devices.
- Root `npm run check` and `npm run build` passed after the timing, sound and admin corrections. A real local practice match with a 120ms base reveal produced 1299ms remaining for a correct-answer flight and 2899ms for the final streak milestone, with exact authoritative score components. The local fixture has two questions; 3/5/7/11/13/15 milestones are covered by the browser and server tests.

The local interactive effect preview is available at `/tests/match-effects-preview.html`. Admin controls are under **Game Settings → Match feedback**; saves affect newly created matches/challenges. Existing matches keep their captured policy, and short pacing keeps numeric bursts within the remaining reveal budget without delaying play.

## Predeployment review

- Fixed stale visual score totals when an off-screen destination skips its point flight. The counter now immediately displays the authoritative total.
- Fixed the animation-failure fallback: an exception during reveal setup cancels scheduled motion and sounds and restores the exact score. Both score cases were reproduced with failing browser regressions before the fixes.
- Fixed an admin sound-preview race where a pending media play promise could schedule score sounds after mute, reduced motion, or unmount. All three regression cases failed before the fix and pass afterward. Draft changes to point breakdown also refresh the animated packets, and preview timing copy reflects whether a headline actually appears.
- Verified 30 effect/preview/saved-challenge browser cases (29 in the combined run and the animation fallback in a focused rerun after correcting its assertion to exclude CSS animations), all 41 settings tests, and the actual local admin preview including packet toggling and sound audition. The unchanged backend retains the server, SQL, and live-match verification recorded above.
- Root `npm run check` and `npm run build` passed again after the review fixes.
- Deployment requires migration `119_match_feedback.sql` before the new runtime. `scripts/deploy-production.sh` already applies release migrations before replacing Nakama. The subsequent authorized deployment is recorded in [VPS-DEPLOYMENT-2026-10-06.md](../../VPS-DEPLOYMENT-2026-10-06.md).
