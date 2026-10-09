# Supplied audio integration

Sources are the user-provided `Desktop/sounds/quizup-audio/clear-names` and `Desktop/sounds/quizup-audio/all` collections; the latter contains 49 files, including alternate recordings and timing variants. Thirty source files are currently used (26 effects and 4 streamed tracks). Originals are unchanged. `client/public/sounds/quizup/manifest.json` records source filenames, SHA-256, trims, durations and sizes.

| App event | Supplied clip |
| --- | --- |
| Buttons / answer selection | 150 ms click |
| Navigation | Screen switch |
| Play topic selection | 850 ms play-topic pad excerpt, replacing the generic click |
| Cancel search button | 300 ms sideways swish, replacing the generic click |
| Active opponent search | Quiet world-opponent pulse at entry and every 8 seconds |
| Search background | Quiet short-pad loop, streamed only while actively searching |
| Match found / countdown / round transition | Play game / round count / swish down |
| New question | Question appears |
| Server acknowledges your answer | Quiet questions-answered excerpt |
| Confirmed correct / wrong / timeout | Correct answer / incorrect answer / out of time |
| Confirmed streak milestone | Short wildcard accent |
| Unanswered time warning | One short excerpt from the stress tick |
| Failed answer submission | Error excerpt |
| Confirmed win / loss / draw | Short one-hit result cues |
| Incoming challenge | Challenge excerpt, once per challenge |
| New match XP / level / reward | XP gain / level up / achievement |
| Tournament countdown / win / loss | Coin matchup / short tournament result excerpts |
| Ranked / practice / tournament play | Gameplay / single-player / tournament music |

Opponent correctness is never announced before reveal. Spectators do not receive personal result cues. Historical XP receipts are silent; match rewards respect celebration preferences and play once. Pending/void results do not announce a winner. Existing haptic preferences remain independent.

Achievement reveals use the supplied `achievement_1.ogg` (`17-achievement.ogg`) recording, including when the same receipt also advances a level. A fresh reward's Next/replay controls use that cue without layering the generic button click. Plain XP receipts keep the XP-gain or level-up recording. Historical awards have no automatic cue; explicit replay remains available and respects sound settings.

For an audible result preview, open `/tests/progression-harness.html?sound&game&motion&award=correct_answers_250#/play` and press Play preview. Add `outcome=loss` or `outcome=draw` to hear the corresponding result. The gesture enables browser audio before the scene starts; fixture account/settings writes use separate storage keys from the app.

Effects use mono MP3, peak limiting and gain balancing. The 26 unique effects total 403,979 bytes; each is below 50 KB. Click and answer selection share one decoded source. The four streamed tracks total 8,455,702 bytes and share one retained native streamed audio element; they are never decoded into the short-effect cache. Music runs during active searching and the match, with separate music/effect volume and mute controls. A dedicated Web Audio gain node controls the stream, including when the browser ignores the native media volume setter. Its audio context suspends outside playback and is independent of Howler's automatic idle suspension.

Effects preload when enabled. An unavailable/loading effect is skipped without blocking an action or replaying after the download. Failed effects retry on connection return or a later event after a five-second backoff; an eight-second deadline bounds initialization for stalled requests. Repeated copies of the same effect are debounced, while a different immediate cue (such as a submission error following a tap) replaces it. Browser gesture unlock may retain one ready cue per channel for at most 120 ms. After initial permission, fresh server events can wake an idle engine without another tap. Hiding the app, page suspension or muting cancels cues; hidden cues are not replayed. Phase changes stop old round feedback, and leaving a match releases the music source. Audio failures cannot delay transport or prevent authoritative score/result updates.

When music is enabled, a real gesture can prime its retained element with a tiny inline silent WAV before an asynchronous match start. This downloads no music in menus. Mode changes reuse that element, cancel abandoned playback attempts and stream only the current track. Connection return retries a failed track; page restoration resumes current music without replaying effects. Interrupted priming releases the silent source. The gain path follows [MediaElementAudioSourceNode](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/createMediaElementSource); the retained element addresses [WebKit's per-element autoplay permissions](https://webkit.org/blog/7734/auto-play-policy-changes-for-macos/). Native media volume has [limited cross-browser availability](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/volume).

Rebuild assets with `python3 scripts/prepare-quiz-audio.py /path/to/quizup-audio/all` (the legacy `clear-names` folder is also supported). Use `--only search-pulse topic-select dismiss searching` to update just the new assets while preserving the existing manifest entries (requires ffmpeg and ffprobe). The development-only `/tests/audio-harness.html` auditions individual cues; `/tests/match-effects-preview.html` has a sound toggle for simulated gameplay. Neither fixture is included in the production entry build.

Browser regression coverage: `audio-lifecycle.browser.cjs`, `match-audio.browser.cjs`, and the existing match suites. Store coverage: `question-sequence.test.cjs` and `game-review-recovery.test.cjs`.

Local review on 2026-09-28: production build and lint passed, alongside 51 browser checks and 33 store checks. The added checks cover idle wakeup, immediate error feedback, failed/stalled downloads, ignored native volume setters, retained music elements, backgrounding, interrupted priming and connection recovery. These use headless Chromium; physical phone audio latency and perceived volume still need device testing. A native WebKit run was unavailable because this host lacks its required shared libraries. The preview pages save fixture preferences/account data under separate keys from the main app.

The reviewed version also completed 20 simulated rounds at 4× CPU throttling with both music and effects enabled: 43 effect cues, exactly one playing music stream, 1,495 frame samples, 16.7 ms p95 frame interval, zero long tasks, zero effects running past their budget, no leftover effect layers on the next question and no page errors. This measures browser rendering under synthetic throttling, not physical device audio output latency.


Search audio is driven by the actual connected matchmaking state, independent of decorative map pins. Cancelling, joining an opponent, losing the connection, leaving the page, or disabling effects clears the pulse timer and active search voice. Hidden pages do not run the pulse timer; returning schedules a fresh interval without replaying missed pulses. Music uses the same retained streaming element as gameplay, at 65% of the selected music level during search, so search and gameplay tracks never layer. No audio is attached to individual decorative player pins. Unused opponent correctness clips and long result variations are deliberately not layered over the player's existing feedback.

Local placement verification (2026-09-30): client production build and lint passed. Nineteen browser audio checks passed, covering decoded samples and file budgets, dedicated topic/cancel cues, search-to-match handoff, disconnection, mute, hidden pages, page suspension, stalled downloads, and the real answer-tap path. New assets total 180,843 bytes. Physical phone speaker balance and perceived latency are not measured by these browser checks.

Deeper lifecycle review (2026-09-30) reproduced and fixed three issues:

- A `pagehide` event can arrive before `document.hidden` changes. Late gameplay events, connectivity events or state changes could restart audio in that gap. A shared page-lifecycle guard now blocks music, effects and haptics until the page returns.
- Toggling sound settings while suspended recreated the search pulse timer because suspension was tracked inside a React effect. Search pulses now use the shared guard and resume with a fresh interval.
- A delayed cancellation response stopped the new cancel swish before it finished. Scene cleanup now removes old gameplay/search sounds while allowing the short interface cue to finish. Muting, suspension and teardown still stop every effect.

Verification for this review: 25 browser checks and 52 game-store checks passed, along with client production build and lint. Additional cases cover cancelling while the music response is delayed, enabling effects during suspension without replaying missed cues, and suppressing late gameplay vibration until return. Results are in `logs/audio-deep-browser.log`, `logs/audio-deep-edge-tests.log`, `logs/audio-deep-game-tests.log`, `logs/audio-deep-build.log` and `logs/audio-deep-lint.log`. These are local Chromium checks; no deployment or physical-device latency measurement was performed.
