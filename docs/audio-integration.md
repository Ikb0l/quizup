# Supplied audio integration

The source is the user-provided `Desktop/sounds/quizup-audio/clear-names` collection. Originals are unchanged. `client/public/sounds/quizup/manifest.json` records source filenames, SHA-256, trims, durations and sizes.

| App event | Supplied clip |
| --- | --- |
| Buttons / answer selection | 150 ms click |
| Navigation | Screen switch |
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

Effects use mono MP3, peak limiting and gain balancing. The 23 unique effects total 380,856 bytes; each is below 50 KB. Click and answer selection share one decoded source. The three full music tracks total 8,297,982 bytes and share one retained native streamed audio element; they are never decoded into the short-effect cache. Music runs during the match, with separate music/effect volume and mute controls. A dedicated Web Audio gain node controls the stream, including when the browser ignores the native media volume setter. Its audio context suspends outside playback and is independent of Howler's automatic idle suspension.

Effects preload when enabled. An unavailable/loading effect is skipped without blocking an action or replaying after the download. Failed effects retry on connection return or a later event after a five-second backoff; an eight-second deadline bounds initialization for stalled requests. Repeated copies of the same effect are debounced, while a different immediate cue (such as a submission error following a tap) replaces it. Browser gesture unlock may retain one ready cue per channel for at most 120 ms. After initial permission, fresh server events can wake an idle engine without another tap. Hiding the app, page suspension or muting cancels cues; hidden cues are not replayed. Phase changes stop old round feedback, and leaving a match releases the music source. Audio failures cannot delay transport or prevent authoritative score/result updates.

When music is enabled, a real gesture can prime its retained element with a tiny inline silent WAV before an asynchronous match start. This downloads no music in menus. Mode changes reuse that element, cancel abandoned playback attempts and stream only the current track. Connection return retries a failed track; page restoration resumes current music without replaying effects. Interrupted priming releases the silent source. The gain path follows [MediaElementAudioSourceNode](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/createMediaElementSource); the retained element addresses [WebKit's per-element autoplay permissions](https://webkit.org/blog/7734/auto-play-policy-changes-for-macos/). Native media volume has [limited cross-browser availability](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/volume).

Rebuild assets with `python3 scripts/prepare-quiz-audio.py /path/to/quizup-audio/clear-names` (requires ffmpeg and ffprobe). The development-only `/tests/audio-harness.html` auditions individual cues; `/tests/match-effects-preview.html` has a sound toggle for simulated gameplay. Neither fixture is included in the production entry build.

Browser regression coverage: `audio-lifecycle.browser.cjs`, `match-audio.browser.cjs`, and the existing match suites. Store coverage: `question-sequence.test.cjs` and `game-review-recovery.test.cjs`.

Local review on 2026-09-28: production build and lint passed, alongside 51 browser checks and 33 store checks. The added checks cover idle wakeup, immediate error feedback, failed/stalled downloads, ignored native volume setters, retained music elements, backgrounding, interrupted priming and connection recovery. These use headless Chromium; physical phone audio latency and perceived volume still need device testing. A native WebKit run was unavailable because this host lacks its required shared libraries. The preview pages save fixture preferences/account data under separate keys from the main app.

The reviewed version also completed 20 simulated rounds at 4× CPU throttling with both music and effects enabled: 43 effect cues, exactly one playing music stream, 1,495 frame samples, 16.7 ms p95 frame interval, zero long tasks, zero effects running past their budget, no leftover effect layers on the next question and no page errors. This measures browser rendering under synthetic throttling, not physical device audio output latency.
