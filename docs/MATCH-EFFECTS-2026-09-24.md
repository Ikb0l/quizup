# Match effects — September 24, 2026

Implemented locally for the owner's test at http://localhost:5200, then deployed
to the standalone VPS as [bk-20260924-01](VPS-DEPLOYMENT-2026-09-24.md) and
synchronized to GitHub afterward. No agents, server rebuild, schema change or
timing/scoring change.

## Design constraint

The owner explicitly wants the established match design preserved and enhanced.
Keep its dark arena, centered white answer rows, portrait sizes, leader flames,
green/red score identities, side score bars and reading-countdown card. The earlier
alternative layout was rejected and removed. Do not reintroduce its palette,
progress row, placeholders, left-aligned answer labels or compact reading strip.

## Delivered

- Correct answers use emerald gradients, bright edges, a drawn check, a short
  light sweep and sparks. Wrong answers use a readable coral gradient, an X badge
  and a brief nudge inside the selected row. Labels and touch targets stay fixed.
- Answer rows have press feedback and a desktop hover sweep. Options become
  available together; their entrance fades without translating the hit areas.
- The original circular timer has a moving tip following its actual remaining
  arc, digit transitions, amber warning and coral final-second pulses. Selection
  quiets the clock. Short question limits use smaller warning thresholds.
- The reading ring interpolates smoothly and its numeral has a small entry cue.
  The server still controls the reading boundary and full answer deadline.
- Score bars charge from the previous server score to the revealed score, with
  a light sweep and edge flash. The displayed score and accessible value update
  immediately to the exact total; particles fly to the corresponding portrait.
- Confirmed streaks show a flame burst. Lead changes and ties get short feedback.
  Streak milestones use the existing streak sound instead of stacking it with
  the normal correct sound. Settings and hidden-tab behavior are respected.
- Selection, server acknowledgement, retry and timeout have distinct feedback.
  Opponent acknowledgement reveals no choice or correctness and follows the
  opponent-progress setting. Practice and spectators retain appropriate behavior.
- Reveals have one animation owner, a bounded recent-round cache, cancellation
  on viewport/visibility changes and immediate interruption by the next question.
  App and system reduced-motion preferences retain static, readable feedback.
- A small band is reserved consistently on short screens so translated feedback
  cannot cover an answer or fall below the viewport. Normal arena composition
  remains unchanged; long questions and passages retain internal scrolling.

## Question weight and vertical-bar follow-up

The owner found the first bar treatment too subtle and requested bolder questions.
Questions now use the existing self-hosted Nunito at weight 800 (previously 600),
keeping their sizes, centering and scrolling behavior.

Vertical score rails now have tinted tracks, quarter marks, brighter shaded fills
and a glowing three-pixel edge. The edge moves independently from the scaled fill
so it remains visible at low scores. It is hidden at zero. Leading/trailing colors
still follow the existing green/red relationship; ties and practice stay neutral.
Confirmed points trigger a sweep through the whole track and an edge pulse,
bounded to 900 ms and the server's reveal-effects/reveal limits. Fill and edge
move together from the previous authoritative score; exact totals update at once.
The existing motion preferences, cancellation and replay protection still apply.

Follow-up verification: 24 browser checks passed across gameplay, live arena,
mobile layout and image questions. The checks now also verify edge alignment at
the start/middle/end of a score animation, consistent edge thickness, no marker
at zero and hidden-tab cancellation. Client lint and build passed. Screenshots
at low/high scores and during the sweep are `bold-rails-*.png`; corresponding
check logs are `bold-rails-*.log` in the evidence directory below.

## Verification

- 187 client unit tests passed, including new streak milestone/replay cases.
- 37 unique browser checks passed across gameplay effects (11), live arena (5),
  sequence/results (12), mobile layout (5), image questions (3) and audio (1).
  Focused reruns covered the final timer colors and short-screen feedback.
- Checks include fixed answer geometry, authoritative timing, retries,
  acknowledgement privacy, exact points, before/after score-bar values, streak
  bursts, hidden/reconnected rounds, reduced motion, EN/UZ, long copy and images.
  Result text meets a 4.5:1 contrast check against every gradient stop.
- Client lint and production build passed.
- A real local five-question Science practice session completed, with five answer
  submissions and no uncaught browser errors. Answers were arbitrary; this was a
  flow check. Correct/streak/lead transitions use controlled browser fixtures.
- Chromium browser verification includes phone, landscape, tablet and desktop
  viewport sizes. Physical-device haptics were not measured.

Evidence: `logs/gameplay-polish-20260924/`, including `live-practice.json`, the
recording in `video/`, screenshots, unit/browser results and build/lint logs.
Earlier screenshots named `reading-first`, `answers-first` and `layout-*` show
the rejected draft, not the final implementation.

Player: http://localhost:5200. Admin: http://localhost:3001. Nakama: port 7350.
The managed local services are running. Existing unrelated UI work is preserved.
