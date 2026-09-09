# Match presentation and motion — September 6, 2026

The user's R12 result screenshot and R08 introduction determine the hierarchy. The supplementary question reference informs the centered question, circular timer, white answer panels and opposing scores. The implementation uses native CSS motion; no new animation dependency or generated artwork was required.

## Composition

- Question: compact centered topic toolbar, opposing green/coral scores, a blue circular timer, clear question typography and centered white answer panels.
- Reveal: the question and answers keep their positions, including wrapped options and reading passages. Space for correctness/selection labels is reserved. Feedback appears below the answers. The opponent marker is rendered only from the authoritative reveal, never from a live answer acknowledgement.
- Results: gradient victory heading, actual scores and portraits, a lightning divider and the reference's green Rematch / coral Another opponent / blue Review actions. Detailed performance remains below those actions. Defeat, draw, practice and spectator presentation keep their own meanings. Winner coloring follows the actual winning player.
- Review: the existing session answers, passage and explanations remain inside the keyboard-accessible dialog; close restores focus to its trigger.

## Motion specification

| Element | Trigger | Treatment | Duration | Reduced motion |
|---|---|---|---|---|
| Question | New server question identity | Short rise/fade | 320 ms | Immediate |
| Answer panels | New question | 8 px rise, 25 ms stagger capped at five steps | 320 ms | Immediate |
| Selected answer | Local submission | Small settle; blue selected state | 240 ms | State color only |
| Correct/wrong answer | Server reveal | Small settle; persistent correctness text and icon | 240 ms | Text/color/icon only |
| Score | Changed authoritative score | Vertical settle and small scale pulse | 320 ms | Exact score immediately |
| Points gained | Server reveal | Short upward entrance | 320 ms | Exact points immediately |
| Result title and players | Result arrival | Short rise/fade | 400–480 ms | Immediate |
| Victory particles | Local player wins | 12 decorative bars, single outward burst | 800 ms, at most 70 ms stagger | Hidden |
| Rematch dots | Local request pending | Three gently moving dots beside explicit status | 1200 ms loop | Static status |
| Introduction identities/divider | Actual players arrive | Opposing 16 px entrances, line reveal | 420 ms | Immediate |
| Countdown number | Server countdown changes | Small score-style pulse | 320 ms | Exact number immediately |
| Review | Dialog opens | Existing dialog entrance, first answer card only | 180 / 320 ms | Immediate |

Durations and easing live in `match-motion.css`. Each element has one animation owner. Interactive answer entrances use backwards fill, so completed entrance keyframes cannot override later press feedback. The victory burst has a transparent resting state and ends without a timer or DOM cleanup task.

No animation controls gameplay state, delays a question, interpolates a factual score or waits for `animationend`. Question identity keys restart question entrances on the next round, while ordinary clock updates preserve their DOM nodes. CSS owns presentation only; server countdown, reveal pacing, question count, scoring, rematch eligibility and existing audio/haptic preferences remain in force.

Both the operating-system reduced-motion query and the app's Reduced motion setting gate the new spatial effects. Text, correctness icons, exact values and all actions stay visible without motion.

## Validation evidence

- `logs/match-refine-qa.cjs`: English/Uzbek, 320/390/768/1280px; question, submitted answer, correct/wrong reveal, win/defeat/draw/practice/spectator results. No horizontal overflow or axe A/AA violations. Long passage/option bounds match before/after reveal. Review keyboard entry, focus restoration, explanations, rematch pending/acceptance/expiry checked.
- `logs/match-refine-lighthouse-*.json`: accessibility 100 for question, reveal and victory.
- `logs/match-refine-live.cjs`: actual practice and two-player three-question matches, correct review history, real rematch and surrender. Temporary category count was restored in `finally`; runtime used the effective 56-second admin timer. No application runtime errors occurred in the completed run.
- `logs/match-refine-motion.cjs`: animation events, stable DOM across clock ticks, next-question interruption, victory particle completion and both reduced-motion controls. `logs/match-refine-motion-demo.webm` uses controlled browser fixtures to make short effects inspectable; it is not a recording of a human match.

The browser scripts, recordings, screenshots and logs are local ignored artifacts. Durable historical review, question reporting, tournament-specific presentation and the agreed later social capabilities retain their previously documented scope.

## Experience update — September 6, 2026

The current game uses 72px mobile / 88px larger-screen portraits, an 80px circular clock with a moving endpoint, a brief scale cue on the final five seconds, and progress driven by the existing server clock. The question and reveal retain identical content geometry. Shared Plus Jakarta Sans typography and one charcoal arena replace the smaller angular scoreboard and layered arena gradients.

`MatchEffects.tsx` adds two decorative effects with native Web Animations; these elements have no CSS/Motion animation owner:

- A short round-number cue uses the admin round-pulse setting and timing, capped at 1100ms and 20% of the question limit. It has no pointer events, introduces no new gameplay phase, and is skipped when its window already elapsed on reconnect.
- Positive server awards travel from the correct answer toward their actual player portraits, followed by a brief halo. Both players and solo play use their own reported awards. Exact totals are visible immediately; no interpolated score replaces server data. Zero awards produce no trail. Duplicate reveals with the same awards do not replay the effect. Every trail and halo fits inside the actual reveal budget, including short presets. Unmount, reduced-motion changes, scrolling, resizing and visibility changes cancel measured paths.

The versus display now derives a decreasing number and ring from the received countdown. Reaching zero does not start a question locally; the server phase still controls progression. Introduction portraits are larger, with the same coral/charcoal palette.

The local admin configuration previously used Balanced ranked (2s countdown), Turbo practice (0s) and Fast tournaments (1s), all without round introductions. At the user's request all three now use the existing Classic preset: 3s countdown and enabled round cues, with a separate 1000ms reveal override to keep the game moving. The countdown stays independent from the new Time between rounds control in Game Settings → Flow Speed Presets. This is the retained local configuration; other game settings were preserved. Snapshots and verification are in `logs/flow-pacing-*` and `logs/reveal-delay-*`.

`logs/game-experience-motion.log` verifies visible/finalized trails and halos, distinct player destinations, exact totals, duplicate events, next-question interruption, countdown/ring progression, click-through round cues, stable DOM across clock updates, expired-answer locking, hidden timer, zero awards, and live OS/app reduced-motion changes. Fixtures affect browser state only. `logs/game-experience-layout.log` records EN/UZ at 320/390/768/1280 across nine game states, long-content alignment, review/rematch interactions, no axe violations and Lighthouse accessibility 100 for question/reveal/victory. These are implementation checks, not a certification of overall product quality.
