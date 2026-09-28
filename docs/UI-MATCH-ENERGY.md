# Match energy and topic selection

Implemented and verified locally on 2026-09-28, without agents. This change is not deployed or pushed. The older competition release manifest is a historical snapshot; the newer build fingerprints are in [the UI verification snapshot](../logs/ui-energy-verification/snapshot.json).

## Match presentation

- The existing question and answer layout remains. One large focal celebration occupies the revealed question area above the answers, with a horizontal composition on short phones and a side composition in landscape. Geometry is measured from the actual layout. Answer targets do not move.
- Streak milestones scale with the current question count: approximately 20%, 33%, 47%, 67% and 100%, rounded, deduplicated, with a minimum of three correct answers except in a two-question format. Seven questions produce 3/5/7; fifteen produce 3/5/7/10/15; thirty produce 6/10/14/20/30. Overtime uses its current block length and server-confirmed streak reset.
- Five visual tiers coordinate the large number, title, flame, crest, rings and bounded particles. Points land first so the flight does not cover the headline; the headline then collapses toward the player's avatar. The avatar retains confirmed progress toward the next reachable milestone. A miss, a new overtime block or a missing reveal clears stale progress.
- Lead-taking and comeback moments use confirmed before/after scores. Close-score text reports the actual gap. Perfect-accuracy and final-question winner badges require a completed result and complete server statistics; forfeits, void and pending results do not produce them. All-time personal records are not inferred from a stale or missing profile.
- Score, bar and portrait impacts share the existing cancellable reveal budget. There is no added gameplay phase or answer delay. Incoming questions, hidden tabs, scrolling and resizing cancel the effects; reconnects do not replay them. Reduced motion keeps the textual facts and avatar count without the bursts.
- Streak sound intensity follows the same adaptive tiers, using the existing decoded sound at a slightly higher pitch. No extra audio assets, stacked voices or vibration events were added. Avatar flames reuse the original fire artwork with transform/opacity motion instead of continuously repainting SVG turbulence.

## Topic picker and setup

- The live row contains up to five active topic families ranked by running match count. Subtopic activity rolls up to its parent once. On phones it scrolls horizontally; wider screens show all five together. It never pads the list with invented activity.
- `get_topic_activity` reads the authoritative live match index, excludes waiting/finished games and returns counts only. A node-wide five-second cache is shared by runtime instances. Match labels change at start and finish, without per-tick database writes. The 10,000-match sampling boundary is explicit; sampled responses use “Playing now” and lower-bound counts rather than claiming an exact ranking.
- The open topic list refreshes every 15 seconds and pauses while hidden. Loading, unavailable and empty activity leave normal topic selection usable. Search filters the full catalogue, independently of the live row.
- The topic list, selected-topic header, subtopics, rating choices, ranked/practice selector, rule chips and primary action use the app's existing coral and dark palette. Artwork remains compact. Keyboard focus, selection semantics, single submission, safe areas and reduced motion are preserved.

## Verification

| Check | Result |
| --- | --- |
| Client production build and lint | Passed |
| Client unit tests | 231 passed |
| Server build and default suite | 596 passed; 55 opt-in checks skipped |
| Gameplay, effects, sequence, portrait, audio and picker browser checks | 65 passed across eight files, including the separate final result-badge check |
| Native Nakama 3.21.1 activity check | Seven real local practice matches across five parent topics; aggregation, shared cache and removal after completion passed |
| Layout review | Portrait down to 320×568, landscape, desktop, English/Uzbek, long content, images, reduced motion and keyboard selection |

Logs and fingerprints are in [logs/ui-energy-verification](../logs/ui-energy-verification/). No migration was needed for topic activity.

A limited production-browser run at 390×844 with 4× CPU throttling recorded a 16.8 ms 95th-percentile frame interval across three reveals. The first reveal still had an 83.3 ms maximum frame and one 50 ms long task; the later reveals had no long tasks. These are desktop Chromium measurements with profiling overhead, not a claim of smoothness on every physical phone. Real-device verification remains appropriate.

## Local previews

- [Match effects](http://localhost:5200/tests/match-effects-preview.html): choose a match length to regenerate the milestone buttons, then preview each effect, sound, lead change or reduced-motion state.
- [Topic selection](http://localhost:5200/tests/topic-picker-harness.html?active=1): click **Open play**. Counts in this isolated visual fixture are simulated; the separate native check above verifies the real server endpoint.

The client preview does not modify the user's account or settings. These pages are development fixtures, not production routes.
