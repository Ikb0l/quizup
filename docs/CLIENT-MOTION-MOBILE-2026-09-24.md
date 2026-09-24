# Client motion and mobile polish — September 24, 2026

This work was first verified locally and is now deployed to the standalone VPS as
[bk-20260924-01](VPS-DEPLOYMENT-2026-09-24.md), with its source subsequently
synchronized to the GitHub `production` branch.

## Changes

- Shared buttons have press/release feedback, retain their label and width during
  loading, and prevent duplicate clicks while pending. Auth controls, topic cards,
  filters, switches, Home actions and navigation have short interaction effects.
- The selected navigation indicator moves between tabs. Decorative motion follows
  the app/OS reduced-motion preference and pauses when the app is hidden.
- Lazy application loading keeps a visible branded status instead of a blank gap.
- Results use compact scores, portraits and headings, with actions before optional
  progression details. Defeat gets restrained motion, and short landscape uses two
  columns. At 320×568 the first loss-screen action starts around y=339 instead of
  y=545; large score fixtures remain separated. The answer-review sheet also
  follows the visible viewport so its close footer remains reachable in short
  landscape.
- Small phones use two topic columns with readable captions. Topic actions fit,
  long headings wrap, People tabs stay touchable, and lower content can scroll
  above the fixed navigation. English and Uzbek layouts are covered.
- The admin tournament editor gets an opaque, bounded dialog with internal
  spacing, a scrollable form and accessible footer. Its former glass background
  came from a broad shared utility selector.
- The active tournament card on Home explicitly uses light title and muted light
  status text on its dark panel. Long names and the action button wrap within
  narrow screens; surrounding light tournament surfaces keep their own colors.
- Topic progress uses a dark-surface palette for its transparent section and
  adjacent tabs. Its heading contrast against the lighter gradient improved from
  about 1.33:1 to 9.96:1. Standalone progression retains its light palette.
- About this topic uses aligned rule labels and clear Practice / Play with friends
  rows, stacked on phones and paired on wider screens. The trailing arrow emoji
  are removed. Existing SVG icons, translations and action callbacks are retained.

Match rules, answer timing, server tick rate and database schema are unchanged.

## Verification

Client unit tests: **185 passed**. Admin unit tests: **113 passed**. Both frontend
lint and production builds passed. Admin browser checks covered paused and
registration edit steps, narrow/desktop layouts, scrolling, review, and Escape.
Changing an editor step resets its scroll position to the top.
Across this work, **73 unique client browser tests passed**; overlapping reruns
are counted once. The final affected-suite run passed 15/15, and the combined
progression/match run passed 36/36. The latter caught and verified restoration
of the existing 48px minimum height for the result screen's Back action.
Browser suites cover mobile layout, existing product motion, community discovery,
profiles, loading/buttons, match sequence/results, mobile screen layouts and tab
motion, progression journeys, tournament text contrast, and topic actions/contrast.
The mobile screen matrix covers eight screens at 320×568, 390×844 and
667×375 in English and Uzbek; it asserts scroll reachability and no horizontal
overflow, including long names.

A real local `wsl_player` session logged in, completed five practice questions over
Nakama WebSockets, and reached results with no JavaScript page errors. This is a
local functional smoke test, separate from synthetic layout fixtures. Windows
`curl.exe` returned HTTP 200 for the player, admin and Nakama health endpoint.

Screenshots, browser evidence, check logs and an interaction video are under the
ignored `logs/client-polish-20260924/` directory. Browser verification used desktop
Chromium with phone viewport/touch emulation; physical iOS/Android testing remains
for the owner's local review. Synthetic tests are not a new capacity measurement.
Admin editor screenshots and its check logs are in `logs/admin-editor-20260924/`.

## Local operation

- Player: <http://localhost:5200>
- Admin: <http://localhost:3001>
- Nakama API: <http://localhost:7350>

The existing isolated WSL database/runtime is used. Credentials and start/stop
commands are in [LOCAL_WSL.md](../LOCAL_WSL.md). Vite polling is enabled because
Windows edits on the mounted drive were not always noticed by the WSL watcher.
The launcher now compares directory identity rather than case-sensitive path
strings when recognizing its own processes.
