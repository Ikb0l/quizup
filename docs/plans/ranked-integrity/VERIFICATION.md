# Verification and release checklist

Status: implemented, verified locally and deployed on 2026-10-12. See the [production deployment and recovery record](../../VPS-DEPLOYMENT-2026-10-12.md).

The production release includes migrations 168–170 and the fair-play worker. All 169 migration files verify; public player/Admin checks, 549 frontend hashes and runtime readiness pass. A restored production-copy rehearsal verified actual ranked play, private opponent history, flagged-account denial, worker execution and admin/player permission boundaries. Protected data and unrelated services were preserved. The local evidence below remains distinct from these deployment checks.

## Admission and lifecycle

- Eligible human account succeeds; banned/disabled/explicit bot/test/QA accounts fail.
- Expired/revoked bans and a season-only opt-out do not exclude ordinary ranked play.
- Both participants checked, authoritative metadata only; raw native tickets cannot bypass checks.
- Ban after ticket admission or after allocation is caught before the first question.
- An unstarted cancelled game has zero MMR, zero conduct punishment, released ownership and season allocation; an already-started game settles normally.
- Eligibility database failure gives a retryable error and cannot admit ranked play; no private notes leak.
- Learning, practice, direct challenge/rematch, tournament policies and player recovery remain compatible.

## Opponent preference

- Histories bounded, private, sorted by original completion time, unique, and idempotent.
- Delayed receipts, draws, played forfeits, corrupt history, and absent storage covered.
- Existing native parser accepts the generated query and property budgets.
- Native competing-ticket scenario chooses a fresh equally suitable opponent; no alternative still pairs a repeat without extra wait.
- Better suitability, hard 100/150/200 ranges, topic scope, mutual ranges, and client spoofing remain protected.
- Optional read/query-budget failures use existing matching behavior; completion recovery remains idempotent.

## Fair-play data and admin controls

- True combined-pattern fixtures produce explainable evidence. Repetition alone, a small sample, one new opponent, and high accuracy alone do not.
- Actual committed receipt deltas survive clamping and delayed settlement; nonranked, bot/test, unstarted and incomplete sources are excluded or pending.
- Replayed/late sources, duplicate workers, crash recovery, per-row failures, bounded batches, and closed-case follow-ups cannot duplicate evidence or overwrite a finding.
- Fresh permissions checked for reads/mutations/internal cron. Player JWT cannot read queue or run scanner.
- Claim contention, stale revisions, new evidence during review, invalid transitions, reason/date validation and unauthorized overrides rejected.
- Identical lost-acknowledgement retry gives the original result; changed payload reuse rejected; state/event/audit/operation commit together.
- No review decision creates season holds or edits MMR/account status.
- Admin contract tests and interaction checks cover list, detail, loading/error/empty/stale states, filters/pagination, reviewer actions, conflict recovery, auth change and cache isolation.
- Browser review covers navigation, keyboard focus and narrow desktop/mobile layouts; match/profile links encode identities correctly.

## Required integrated checks

1. Validate additive migrations on isolated PostgreSQL and regenerate manifest.
2. Run `npm run check` and `npm run build` at root.
3. Run server and admin test suites; investigate actual failures rather than suppressing them.
4. Run local Nakama 3.21.1 matchmaking/admission proof and fair-play database/RPC checks.
5. Exercise admin workflow in a browser or repository browser harness with realistic RPC fixtures.
6. Independently inspect every agent's implementation, source changes against the captured baseline, and cross-domain invariants.

These checks originally covered implementation only. Production deployment was separately authorized afterward and completed as recorded above. Preserve local test reports with exact commands and results.

## Measured results

| Layer | Result | Evidence |
|---|---|---|
| Root checks | Server type check and both application linters passed | `logs/ranked-integrity-20261012/check.log` |
| Builds | Root client/server/admin build passed; server and admin rebuilt successfully after final runtime/accessibility fixes | `build.log`, `server-build-final.log`, `admin-build-final.log` in the same log directory |
| Server suite | 903 tests: 810 passed, 0 failed, 93 opt-in database tests skipped by the default command | `server-test.log` |
| Admission and season cancellation | 177 focused tests passed, no failures/skips, including actual PostgreSQL migration and lost-acknowledgement cases | [Agent verification](../../../logs/ranked-integrity-20261012/agent1-verification.txt) |
| Admin suite | 299 tests passed across 56 files, no failures | `admin-test-final.log`; final focused auth/review rerun in `admin-focused-final.log` |
| Player browser | 18 checks passed across eligibility, conduct and matchmaking; English/Uzbek cancellation display and zero autoqueue behavior included | `client-browser.log` |
| Native matchmaking | 17/17 checks passed on Nakama 3.21.1 | [Native preference report](../../../logs/opponent-preference-runtime-proof.json) |
| Actual gameplay | 19/19 SDK/socket checks passed against the native runtime | [Gameplay report](../../../logs/ranked-game-runtime-proof.json) |
| Actual evidence scanner | 5/5 checks passed, plus all 24 sources deferred by the timestamp defect recovered without failure | [Scanner report](../../../logs/ranked-scanner-runtime-proof.json) |
| Fair-play database workflow | 15/15 synthetic database workflow scenarios and 14/14 detector tests passed | [Database workflow report](../../../logs/ranked-integrity-fair-play-proof.json), `fair-play-detector-final.log` |
| Actual admin browser | One continuous live-browser scenario with 12 measured checks passed | [Browser report](../../../logs/ranked-integrity-20261012/admin-live-proof.json), `admin-live-browser.log` |
| Migrations | Migration runner verified all 169 migration files, including numbered migrations 168, 169 and 170; no pending changes | `schema-check.log` |
| Worker packaging | All five modified Compose files parsed, shell syntax passed; actual cron shell invoked the authenticated scanner and wrote a fresh heartbeat | `cron-live.log`, `packaging-proof.json` |

The default skipped SQL tests were not counted as passes. The separate admission/season database run and fair-play database proof above cover the new SQL behavior. Counts overlap where focused suites repeat default-suite tests; they are not summed into a single total.

### Actual runtime behavior exercised

The gameplay proof used actual users, WebSocket tickets, authoritative question delivery and result settlement on isolated PostgreSQL 16 and the pinned Nakama 3.21.1 binary. It exercised explicit blocked-account conditions through both search creation and native ticket admission, missing eligibility SQL, expired bans, season-only opt-outs, bans/source failures after allocation, zero-penalty cancellation, and a ban arriving after play began. The already-started game finished normally.

A temporary SQL failure on opponent-history storage rolled back both rating updates and their receipts. The durable completion worker recovered the played forfeit with the original completion time and fixed ±30 result. Repeating recovery changed neither storage versions nor conduct counts. Immediate repeat matching was measured below one second in the preference proof; the separate gameplay proof also observed prompt repeats. These are local measurements, not a production latency guarantee.

Four actual games between the same pair—one completed game and three played forfeits—produced a private case with three +30 forfeits, +90 signal gains, and all four outcomes in its denominator. The native scanner report verifies unchanged gameplay storage, account status, bans and idempotent replay. Formatting account creation timestamps as explicit ISO UTC fixed the Date parser incompatibility found by this proof.

The browser used real token login and real RPC/database responses. It tested keyboard navigation, match/profile links, claim, concurrent revision rejection and explicit refresh adoption, literal rendering of HTML-looking notes, monitor/clear/reopen/confirm, status filters, and widths 1440/390/320. To exercise a lost acknowledgement, the browser proxy let the real server commit, then aborted the HTTP response; after reload the exact operation retried successfully with one operation/event/audit row. Session-expiry cleanup used an injected HTTP 401. Ordinary-player read/review/worker denials used real player authentication and real server permission checks. Ratings, bans and formal season case counts were unchanged by every reviewer finding.

Screenshots: `logs/ranked-integrity-20261012/fair-play-detail-{1440,390,320}.png`.

### Reproduction entry points

- `npm run check` and `npm run build`
- `npm --prefix server test` and `npm --prefix admin test`
- Admission/season PostgreSQL commands: see the agent verification file linked above.
- `server/scripts/opponent-preference-proof-local.cjs`, `ranked-game-proof-local.cjs`, and `ranked-scanner-proof-local.cjs`: fixed disposable database guard and localhost ports; actual runtime must be started with the isolated fixture configuration.
- `server/scripts/fair-play-local-proof.cjs`: disposable database workflow fixtures.
- `PLAYWRIGHT_MODULE=/tmp/pw/node_modules/playwright/test FAIR_PLAY_LIVE_CONFIG=/tmp/ranked-integrity-admin-live.json node --test admin/tests/fair-play-live.browser.cjs`: live browser proof; the scanner fixture creates this private local login file. The script skips unless explicitly provided that fixture.

The local implementation proofs used no live user or production database. Browser, Nakama and PostgreSQL processes started for those proofs were stopped after verification. The original workspace had no Git metadata; review used a captured source baseline, with changed/new source hashes retained in `logs/ranked-integrity-20261012/source-manifest.json`.

## Remaining limits and deployment requirements

- The original implementation proofs were local: Docker was unavailable there, so Compose structure and the worker shell were validated separately. The subsequent VPS deployment verified the actual containers and worker. Production-scale load remains untested.
- Migrations 168–170 were applied before the new runtime; `fair-play-cron` is deployed and healthy. Keep the generated schema manifest, runtime and worker together in future deployments.
- Opponent variety is a native soft score within the existing close-rating band. Native ticket iteration can still yield a valid repeat; no repeat exclusion or new wait was added.
- The detector is informational and deterministic. Account age and repeated opponents alone are not findings; candidate availability is explicitly unknown. It needs production observation before threshold tuning.
- More than 400 ordinary ranked facts for a player in seven days defers that player's analysis and shows incomplete coverage. It does not limit that player's matches. A queue outage never applies a sanction or holds a season.
- Review actions do not reverse ratings or impose account restrictions. Existing separately authorized account tools remain the action path; global rating adjustment retains its existing scope.
