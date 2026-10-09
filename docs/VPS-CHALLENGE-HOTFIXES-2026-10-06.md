# Saved-challenge hotfixes — 6 October 2026

Two fixes followed the [match-feedback rollout](VPS-DEPLOYMENT-2026-10-06.md).
They address slow saved-challenge requests and disappearing score/streak animations.

## Startup transition — 7 October 2026

Starting the first round briefly covered the game with the offline opponent's
portrait. No turn changed: the temporary `arena match-handoff` layers inherited
the arena's opaque background and gradient, and the second portrait's layer
covered the first. The existing animation now uses a transparent background,
leaving the actual round visible throughout both portrait flights. The sole
application source change is in `client/src/styles/match-handoff.css`.

Four browser regressions cover the creator and recipient of a saved challenge,
ranked play and practice. They check that the moving portraits cannot paint a
screen over the round or intercept input, and that their layers disappear. Saved
challenge checks also preserve player identity, opponent-score privacy and a
single start request. Both saved cases failed before the CSS fix and passed
afterward; before/after screenshots confirm the visible difference.

All **52 browser tests** passed, including all 15 saved rounds and their effects,
clock corrections, reduced motion and existing responsive layouts. Root checks,
client type checking and the frozen production build passed. The source manifest
confirms that no other application source changed from the prior release.
Evidence: `logs/challenge-start-20261007/`.

The client update was deployed at **16:47:29 Asia/Tashkent** (11:47:29 UTC).
Switching and verifying all 244 public artifact hashes took 41.22 seconds; this
includes downloads and is not a measured outage. Candidate and public browser
checks passed at 320/390/1280px, including all 26 audio assets, with no JavaScript,
resource or CSP errors. The runtime, database, settings and 40 other containers
were unchanged. The previous client image and overlay remain available for
rollback. Existing app sessions need a reload for the new CSS.
The temporary candidate, local browser-test server and verification tunnel were
removed after the final client/runtime health checks passed.

## Follow-up — full challenge sequence

The user reported that only the first round still animated. A full 15-question
reproduction with production-shaped answer history confirmed that rounds 2–15
were incorrectly marked as already presented. During a saved-session transition,
`RevealScreen` briefly read the previous answer before the provider published the
new snapshot. The previous snapshot suppressed the current round's effects.

The follow-up fix in `client/src/screens/game/GameScreens.tsx` waits until the reveal
question number matches the current question before mounting the reveal screen.
The browser fixture now carries answer history, and a new regression plays all
15 rounds through normal answer/next requests, including the final celebration.
The reproduction now animates every round and every selected streak headline.
Evidence: `logs/challenge-sequence-20261006/`.

The follow-up was deployed at **06:03:47 Asia/Tashkent** (01:03:47 UTC). All
**48 browser tests**, root checks, client type checking and the production build
passed. Candidate/public browser checks and all 244 public artifact hashes passed.
Only the client was replaced; 40 other containers, the runtime and database were
unchanged. The 46.29-second switch-and-verification measurement includes all
public artifact downloads, not just the container replacement. Candidate and local
verification processes were removed.

The browser clock initially started after the fixture's real timers, causing the
new full-sequence test to stall. Installing it before mounting the fixture fixed
the test; the full suite then passed. This non-shipped test correction followed
the artifact build. Application source remained identical to the frozen release.

## Current production release

- Player image: `bk-client:20261007-challenge-start`, revision `d59cb9c56818afaf`.
- Runtime: `1.0.0+ae5124da09768737`, from `bk-20261006-saved-latency`.
- Admin: unchanged `bk-admin:20261006-match-feedback`.
- Active overlay: `/home/quizup/releases/bk-20261007-challenge-start/compose.release.yml`.
- Existing production base Compose file, environment files and project `docker` are preserved.

The first animation hotfix deployment and artifact verification completed at **05:47:17 Asia/Tashkent**
(00:47:17 UTC). Its switch and verification took 48.14 seconds; this includes fetching
and hashing every public build file and does **not** represent a measured outage.
Only the client container was replaced. All 40 other running containers retained their
IDs, start times and expected health. Backend, database, settings and admin were untouched.

The current client serves 244 verified build files and retains 709 older hashed assets for open
clients. Entry HTML remains uncached. Existing Mini App sessions need a reload to use the
new JavaScript. Public player, API and admin health checks report the expected runtime.
The candidate container and local verification tunnel were removed after the public
browser check passed. Final client and runtime health checks passed.

## Saved request latency

PostgreSQL JSONB results were arriving in the JavaScript runtime as byte arrays. The
saved-challenge adapter decoded these by repeatedly concatenating percent-encoded
characters. A typical challenge document caused excessive allocation and garbage
collection. Profiling attributed approximately 56% of JavaScript CPU samples to this
conversion path, explaining why saved challenges were slow while live matches worked.

Six SQL projections in `server/src/features/saved-challenges.ts` now cast the document
to PostgreSQL text. The driver handles UTF-8 conversion, and the existing JSON parser
receives a string. The public data contract, scoring, pacing and expiration rules did
not change. No database migration was needed.

An isolated restored production database compared the same challenge document on the
old and new runtimes. Six reads per version had median latency **2667.5 ms → 97.6 ms**
(about 27 times faster). The complete two-player, 15-question rehearsal measured:

| Operation | Requests | Median | Maximum |
| --- | ---: | ---: | ---: |
| Get | 37 | 103 ms | 153 ms |
| Answer, including retries | 60 | 127 ms | 167 ms |
| Next, including retries | 56 | 128 ms | 186 ms |

The rehearsal preserved Unicode, exact public state, private opponent answers, reading
locks and frozen questions. Retried answers/next calls did not award points or advance
twice. Synthetic accounts and disabled external notifications kept this isolated.
The first two production RPC observations after deployment were approximately 93 ms
and 175 ms; these are a small sample, not a production load test.

The regression test fails against the original byte-array SQL transport and passes
against the text transport. Server verification passed **709 tests**, with 67
environment-gated skips and no failures. Root checks, runtime build and 19 existing
saved-challenge browser tests passed before that rollout.

The runtime switch used a fresh 134,126,242-byte PostgreSQL backup, drained active work
and scoped maintenance lasting 35.91 seconds. All 482 users, 56,466 questions (43,120
active), two challenges and four attempts were retained. Question/image digests matched.
Admissions were restored. The restored test database, runtime container and maintenance
rules were removed. Evidence: `logs/saved-challenge-latency-20261006/`.

## Animation cancellation

Saved challenges use the shared match screens and effects, but fetch their state over
RPC and periodically refresh it. Each response refines the server clock offset.
`ScoreAwards` subscribed to that offset as an animation-effect dependency: a correction
cancelled running animations, after which duplicate-reveal protection prevented replay.
Answer/streak audio runs separately, explaining sound without the visual celebration.

`client/src/components/game/MatchEffects.tsx` now samples the current session clock when
starting a reveal. Later clock corrections continue updating gameplay timers without
tearing down that reveal's animations. Existing cancellation on visibility, resizing,
scrolling, authoritative recovery and actual reveal changes remains in place.

Two new browser regressions exercise real saved-store background refreshes during point
flights and streak celebrations. Both fail on the original implementation. With the fix,
positive and negative clock corrections preserve the same animation instances, deposits
finish at the authoritative score, and the streak badge persists without replay.

All **47 browser cases** across saved challenges, shared feedback and match sequences
passed. They also cover recovery, exact counters, reduced motion, disabled effects,
milestone tiers, mobile layouts and score privacy. Root `npm run check` and the frozen
production client build passed. The frozen source differs from the previous frontend
release only in the effect component and the two saved-challenge browser-test files.

Candidate and public browser checks cover login/registration, deep links, 320/390/1280px
layouts, all 26 audio files, JavaScript errors and CSP/resource failures. The build uses
the unchanged production frontend configuration, and the private-credential artifact
scan passed. Evidence: `logs/challenge-animation-20261006/`.

The first broader test invocation used the match-sequence suite's different default
port; the explicit correct-origin run passed all 47 cases. The first isolated client
build lacked its shared server source directory; including that dependency produced
the verified release. These harness/setup failures are retained in the evidence.

## Recovery and limits

Restricted backups are under `/home/quizup/deploy-backups/` in the corresponding release
directories. Both previous release overlays and images are retained. Client rollback
uses the `bk-20261006-challenge-sequence` overlay for the **client service only**, preserving
the faster runtime. The deployment script automatically restores that client image if
its deployment verification fails. No data restore is part of client rollback.

The expired challenge inspected during diagnosis was an unstarted draft closed by the
existing ten-minute draft limit. The completed current attempt was preserved and its
recipient invitation retained the normal 72-hour window; no expiration policy was changed.

Browser tests used desktop Chromium with mobile viewports. No physical-phone or
concurrency-capacity test was performed, and no GitHub push was made.
