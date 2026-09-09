# Competition and Settings delivery — 2026-09-05

Current continuation status and priorities: [session handoff](../../CONTINUE-HERE.md). Earlier sections retain historical implementation and test context.

The actual Rankings, Season and Settings components now use the screenshot-led visual system. Home/My Profile move Settings to the left side of the coral header, with working topic search on the right. [Design decisions](DESIGN.md) distinguish screenshot evidence from newly designed interiors.

## Rankings consistency update — 2026-09-06

Rankings now starts with the coral header, scope and period controls, followed directly by actual leaders and standings. White surfaces, readable ink, larger player portraits and restrained coral emphasis replace the dark marketing hero and decorative podium blocks. Long podium names truncate visually while their full accessible text and profile actions remain available; score and MMR use consistent stacked lines. The changes are scoped in `people-rankings.css`, shared only with People.

Scoped ESLint and client TypeScript pass. Real populated rankings were checked in English and Uzbek at 320, 768 and 1280px with no overflow or runtime errors. Actual scope/period/topic controls, pagination from 100 to 200 records, profile navigation and browser Back retained their behavior. Axe reported zero violations and authenticated Lighthouse accessibility scored 100. Entrances respect system and app reduced motion. Evidence: `logs/people-rankings-qa.json`, `logs/people-rankings-interactions.json`, `logs/people-rankings-rankings-*.png` and `logs/people-rankings-lighthouse-rankings.json`.

## Local preparation and round pacing — 2026-09-06

At the user's request, the local admin's **Game Settings → Flow Speed Presets** now selects **Classic** for Ranked, Practice and Tournament. This is an intentional configuration change, retained after verification. Each mode resolves to a 3-second preparation countdown, 1000ms reveal override and enabled round introductions/completion pulses (300ms start delay and 1200ms completion delay). New matches read these presets at creation; existing matches keep their captured pacing.

Only `flowPacingProfiles` was sent to `admin_update_game_settings`. A before/after `get_game_settings` comparison confirmed every other returned setting remained unchanged, and refreshed admin controls showed Classic in all three selects. Local backup: `logs/flow-pacing-before-classic-backup.json`; verification: `logs/flow-pacing-classic-change.json`. The later independent reveal-delay control adds `flowPacingProfiles.revealDelayMs`; the local value is 1000ms, verified in `logs/reveal-delay-live-config.log`. This follow-up required a server rebuild/restart, performed with no active matches.

## Behavior and integration

- Rankings retains real scopes, periods, topic choice, pagination and selected-board self position. Rows and prominent player portraits open public profiles. URL filters and reading position survive the return journey.
- Season shows configured dates/name, actual standings and own rating/progress, a configured rank guide, explicit missing/loading/error states and pagination. It loads the leaderboard for the returned season ID, preventing a different season from being combined with its header.
- Settings retains sound, music, haptics, gameplay presentation, auto queue, reduced motion, high contrast, language, notifications, reset and logout. Profile editing is reached through My Profile. Existing unpublished legal-document placeholders are not presented as working links.
- Notifications report save failure and preserve the prior confirmed values. Reset persists the six supported notification preferences before restoring local defaults. Existing server-only quiet-hours/push preferences are preserved.
- Both regular and season standings resolve current account/profile overrides rather than stale record or Telegram names. The shared identity projection includes only display name and avatar URL.
- Season ties use the same rating rank as the self-position query, with user-ID ordering for deterministic pagination. Default season leaderboard lookup uses the active date interval as well as the active flag.
- Ranking offset pagination tracks the next page's offset instead of adding the last offset to all accumulated records. Obsolete responses cannot restore cleared ranking or season data after leaving/changing account.

No database migration is required. Existing rank and season administration remains the source of configuration; the shared rank store retains its five-minute cache. Historical reward configuration is not interpreted as a newly implemented reward/award service.

## Verification

- Client production build and targeted ESLint pass.
- Server build and full suite: **125 passing tests**. New checks cover public identity projection, regular standings using saved overrides, tied/paginated season ranks, zero rating, active-date filtering and configured season fields.
- Real browser flow: Home/Profile gear placement, Settings reload/Back, topic and time filters surviving reload, standings → public profile → Back, persisted local switches, server notification saves, controlled failed save, confirmation focus/Escape and persisted reset.
- A temporary dated local season with two test-account ranking records exercised actual RPCs, own rating/progress, rank guide, standings/profile links and reload. The temporary season/rows were removed and notification preferences restored. That run used explicit test statistics, not production player achievements.
- English and Uzbek at **320/390/768/1280px**: Home/Profile headers, Rankings, Settings, absent/populated Season, topic/rank dialogs and long player names. No horizontal overflow or page runtime errors occurred in successful runs.
- Browser fixtures check three offset pages without skipped players and late ranking/season responses after state reset. The Season Play ranked action overrides a previously selected practice mode.
- Lighthouse accessibility: **100 for Rankings, 100 for Season and 100 for Settings**. The Season Lighthouse run covers the actual between-seasons state; populated-state layout and keyboard behavior were checked separately. These page-level audits are not an app-wide certification.

Ignored evidence is in `logs/competition-*`: journey, presentation, scroll, accessibility scripts/logs, screenshots, Lighthouse HTML/JSON reports, server test/build output and client build/lint output. Populated-season presentation screenshots reuse the labelled temporary integration fixture after its database rows were removed.

## Review locally and remaining work

Open `http://localhost:5200/#/rankings`, `http://localhost:5200/#/season` or `http://localhost:5200/#/settings`. The local database currently has no active season, so its normal screen says Between seasons. Start the WSL stack with `npm run local:up` when necessary.

The tournament journey, admin diagnostics and documented recovery corrections have since been delivered; see [tournament implementation](../tournaments/IMPLEMENTATION.md). Next are notification-inbox completion/polish and account-entry presentation. Durable question history and reporting/moderation still need their planned functional work. The later social phase includes chat and one-way following. Full P3/P4/P5 and the overall 51-state plan are not complete.
