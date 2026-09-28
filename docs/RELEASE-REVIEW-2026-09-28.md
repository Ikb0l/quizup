# Release review — 28 September 2026

Local functional review passed. No production deployment, GitHub push, production data change or external message was performed. Reviewed the accumulated competition/overtime/qualification changes, match presentation/topic selection, community interactions and media, SVG feedback, topic-image cache and compact comment composer. The pending release includes client, admin and Nakama changes; it is not a client-only upload.

## Findings and corrections

- **Fixed:** at 320×568 the matchmaking Cancel button extended below the viewport after the connection cue was added. Short-screen map spacing and duplicated button margins are now reduced; the SVG has an explicit 28px layout box. English/Uzbek portrait, landscape and desktop search checks pass, with action targets at least 44px high.
- **Corrected browser verification:** the boolean-question test imported a second Vite store after hot updates instead of the store used by its fixture. It now uses the fixture's actual game/client instances and still verifies translated true/false choices, canonical submitted indices and the reveal. The button size test now waits for font readiness. The compact-comment resize test waits for the desktop reflow before comparing it with mobile. Assertions were retained rather than relaxed.
- **Corrected native CI verification:** the live-runtime test still submitted the retired matchmaking ticket format and seeded too few questions for the new default overtime reserve. It now starts server-owned searches, sends protocol/generation fields, verifies legacy ticket rejection, uses the expected native matching configuration and provides 24 synthetic questions per topic. Three single/all/multiple topic intersections, atomic storage, Unicode mutation-receipt replay and tournament reconnect/surrender pass on Nakama 3.21.1.
- **Production configuration checked:** a generic build without `VITE_NAKAMA_KEY` fails at runtime as designed. Separate previews compiled with an explicit synthetic key and same-origin proxy configuration pass the player entry tests and admin entry smoke check. These preview artifacts are test-only; deployment must build using this app's existing VPS configuration. Production Compose already requires the frontend key/host. No real credentials were copied into test artifacts or source.
- The suspected saved-photo refresh race did not reproduce through normal navigation or a delayed Saved refresh. Existing photo renewal, removal, account isolation and interaction tests passed; no speculative media changes were made.

## Final results

| Check | Result |
| --- | --- |
| Client production build, ESLint, unit tests | Passed; 244 tests |
| Admin production build, ESLint, full Vitest suite | Passed; 113 tests across 25 files |
| Server build and default suite | 598 passed; 55 opt-in cases/groups skipped |
| Full client browser suite | 209 passed, 0 failed in the final run |
| Fresh UTF-8 database, migrations/checksums, SQL and native runtime | 139 passed, 0 skipped; tournament qualification/start/results, admin artwork/publishing, chat/privacy, notifications, atomic writes, migration boundaries, account admission and live runtime |
| Separate fresh community SQL/media and native RPC/socket checks | 21 SQL/media checks plus 7 live checks passed |
| Configured production client preview | 3 authentication/recovery browser tests passed against mocked APIs |
| Configured production admin preview | Login rendered without page errors or 390px overflow; API access blocked |
| Deployment identity/drain verifier regression | Passed |
| Literal static-asset references | All 46 client and 10 admin references checked exist |

Counts describe separate suites and should not be summed as unique tests. Earlier failing logs are retained alongside successful follow-ups. The first broad SQL run needed `MIGRATION_TEST_DATABASE_URL` for the atomic-write fixture instead of its Docker default; the final isolated run used that supported configuration. No production application behavior was changed to accommodate test failures.

Logs, screenshots, the isolated SQL review runner and source/build fingerprints are in `logs/release-review-20260928/`. The workspace has no `.git` metadata; fingerprints identify the reviewed source, not a GitHub commit.

## Deployment requirements and limits

- Use the coordinated competition release procedure in [the release notes](plans/matchmaking/RELEASE.md). Retain the compatible runtime/recovery code and migration 102 on rollback after new-format matches have been accepted.
- Build with the actual app's VPS frontend/runtime configuration; the generic local `dist` and synthetic-key preview are not deployable production packages. Preserve the app's existing data and secrets.
- Before replacing Nakama, verify backup/restore, real admission drain, zero live games/allocations, settlement backlog and effective configuration. The competition-admission flag alone does not stop practice, friend games or existing tournament starts. Inspect only this app's services during rollout and preserve other VPS apps.
- This review does not certify 2,500/5,000 simultaneous matches or 10,000 sessions. The previously recorded large competition run stopped at its memory guard; its capacity target remains unverified. No new load claim is made.
- Browser checks cover mobile layouts and reduced motion but do not replace testing on physical Telegram iOS/Android devices. Real production Telegram delivery was not exercised.

The existing development app remains available on port 5200. Review-only production preview servers are stopped; the isolated databases and Nakama instances were removed by their runners.
