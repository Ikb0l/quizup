# Admin redesign — October 20, 2026

Implemented from the saved Admin concepts in `output/imagegen/admin-2026-concepts/` and **deployed on October 20** as `bk-admin:20261020-admin-redesign`. The [deployment record](ADMIN-REDESIGN-DEPLOYMENT-2026-10-20.md) covers live verification and rollback. The redesign is included in the October 24 GitHub source checkpoint.

## Implementation

The workspace uses an evergreen navigation rail, lime active states, warm reading surfaces, shared typography, flat metrics, open sections and subtle table dividers. Navigation, search, forms, dialogs and action states follow the same visual language. Existing capability checks, routes, API contracts, confirmation flows and backend behavior are retained.

| Area | Changes |
| --- | --- |
| Workspace | Responsive navigation and header, command search, split sign-in layout, token visibility control, dashboard activity chart and operational notices. |
| Content | Question library, drafts, editor and imports; topic library and editor; AI studio; Home composer with a draft content preview. |
| Competition | Season overview and setup, lifecycle and service controls, tournament list, guided setup, event detail, operations and diagnostics. |
| Players and analytics | Player lists and profiles, match history and detail, progression, referrals, real activity charts and retention views. |
| Moderation | Reports and reasons, community review, restrictions, fair-play queue and evidence views. |
| Operations | Game settings and draft timing preview, rank tiers, jobs and recovery, readable audit fields with full payload disclosure. |

The existing unrouted Donations page also adopts the shared styling; no new route or feature was enabled. Dense tables scroll inside their own regions on phones. The Home preview shows draft content and ordering; it is not a personalized player session. The question editor retains the actual player iframe preview.

All displayed production metrics come from existing application data. Browser fixtures contain fictional data and are separate test entry points. No new dependency, server change, migration or saved setting is part of this redesign.

## Verification

| Check | Result |
| --- | --- |
| `npm run check` | Passed: server type check and client/Admin ESLint. |
| `npm --prefix admin run build` | Passed: TypeScript and Vite production build. |
| Full Admin unit suite | 56 files, 307 tests passed. |
| Final affected-page reruns | Settings/Jobs: 42 passed; command navigation: 1 passed. |
| Workspace browser suite | 4 passed: dashboard data, empty/error/stale states, navigation permissions and keyboard focus, both login methods. |
| Shared UI browser suite | 2 passed: responsive navigation/forms/dialogs and keyboard/error states. |
| Competition browser suite | 21 passed: seasons, championships and tournament operations. |
| Content browser review | 25 viewport checks and 9 interaction scenarios passed. |
| Operations browser suite | 4 passed: 20 route views at desktop/mobile widths, five dense details at 320 px, ten subviews and all eight settings sections. |
| Final audit/timing browser check | Passed after the final label and resolved-timing changes. |

Checks covered 320, 390 and 1280 px layouts, with dashboard coverage also at 1600 px. The fixture runs found no page overflow or browser errors. Content checks exercised bulk selection, navigation, the player preview, answer selection, real file parsing and mapping, publication gating, AI review and draft Home visibility. Operations checks included URL filters/browser back, modal focus, audit payloads and unsaved timing edits.

The final reading-time preview uses the server's resolved value, with the existing two-second fallback. Server normalization currently enforces two seconds, including for older stored overrides.

The implementation build contains 219 files; its artifact manifest and test logs are saved in `logs/admin-redesign-20261020/verification/`. Fixture identifiers were checked and are absent from production JavaScript and HTML. These implementation checks used local components and contract fixtures. Subsequent local-backend checks passed, followed by the candidate and public checks described in the deployment record. Physical-device acceptance remains untested.

## Review evidence

- [Dashboard, desktop](../logs/admin-redesign-20261020/workspace/dashboard-1280.png)
- [Dashboard, phone](../logs/admin-redesign-20261020/workspace/dashboard-390.png)
- [Sign-in](../logs/admin-redesign-20261020/workspace/login-1280.png)
- [Question library](../logs/admin-redesign-20261020/content/questions-1280.png)
- [Home composer, phone](../logs/admin-redesign-20261020/content/home-390.png)
- [Season overview](../logs/admin-redesign-20261020/competition/season-list-1280.png)
- [Players](../logs/admin-redesign-20261020/operations/users-1280.png)

The original design review contains 137 screenshots under `logs/admin-redesign-20261020/`, plus content results and operations measurements. The subsequent local-backend smoke check is under its `local/` directory. Logs and screenshots are local review artifacts, not application assets.

Reusable fixture entry points and browser runners are under `admin/tests/`: `workspace-design`, `content-design` and `operations-design`, alongside the existing shared UI and competition suites. The browser runners accept `ADMIN_TEST_URL`; content review also needs the local player preview server at port 5301. Filesystem polling should be enabled for Vite when running from the Windows-mounted workspace under WSL.
