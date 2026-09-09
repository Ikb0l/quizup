# Discovery milestone — 2026-09-05

Current continuation status and priorities: [session handoff](../../CONTINUE-HERE.md). Earlier sections retain historical implementation and test context.

Latest composition correction: see [the screenshot evidence and current screen structures](REFERENCE_COMPOSITION.md). Home/My Profile use identity above followed topics; Topics opens with collections; Activity is now a real destination. The verification below also records earlier milestones.

This is the first implementation of the [screen plan](../../QUIZUP_2026_SCREEN_PLAN.md). It delivers the discovery journey; the remaining match, profile, competition and social redesigns are later milestones.

## Delivered

- Home: personal greeting and actual match totals, configured banners and featured content, saved topics, competition shortcuts and existing tournament ready/play actions.
- Topics: all active topics, search, category filters, followed-topic filter, empty/error/retry states. The current local database exposes 59 topics.
- Topic Detail: topic identity, actual per-topic match record, follow/unfollow, child topics, practice/ranked entry, topic rankings and friends entry.
- Navigation: Home / People / Play / Topics / Activity, browser history and refreshable topic URLs. Returning from a topic preserves the discovery search. Telegram Back handlers are registered and removed without accumulating callbacks.
- Visual foundation: the supplied screenshot compositions, contemporary typography and spacing, responsive topic tiles, original SVG fallback artwork and self-hosted licensed fonts. Admin topic images take precedence over fallback artwork.
- English and Uzbek copy, keyboard focus, reduced-motion support, loading and failed-save feedback.

The palette and typography are documented in [DESIGN.md](DESIGN.md); the reference decisions are in [art-direction.md](art-direction.md).

## Real data and admin behavior

Topic follows use two authenticated Nakama RPCs: `get_topic_follows` and `set_topic_follow`. Each follow is a separate private storage object, so updates to different topics cannot overwrite one another. The client waits for a successful save; errors preserve the previous confirmed state. Account changes clear cached private data. This uses Nakama storage and requires no SQL migration.

Home reads `get_home_config`, honors the order and visibility of supported sections, and refreshes while visible every 30 seconds and when returning to the page. Banners and featured items use the server's active/scheduled selection. Hiding every configurable section leaves personal topics and navigation accessible. The unimplemented daily-challenge section has no fabricated content.

Category banner targets can use the public category key or the database UUID selected by the admin composer. `get_categories` now includes `databaseId` alongside the existing public `id` for this mapping.

Question counts and timing shown in Topic Detail come from the existing effective category configuration. Topic actions preselect the correct parent/subcategory and mode in the existing match picker; the server remains authoritative for the match. This milestone does not introduce historical QuizUp round or timing constants.

The integration work also fixes three existing issues found during browser verification:

- Home Control received PostgreSQL JSONB as byte arrays. The public and admin Home RPCs now read configuration and banner action data through explicit text casts and JSON decoding.
- Admin session refresh passed a plain object to an SDK method that calls `Session.update`. It now restores an actual SDK Session before refreshing.
- The Home composer repeatedly replaced an unchanged draft while synchronizing its snapshot. It now replaces a pristine draft only when the server snapshot changes, preserving local edits and allowing them to be published.

WSL development now starts both Vite apps with file polling so edits on the Windows mount are picked up reliably.

## Verification

- Server: 108 tests passed, including follow authorization, persistence, concurrent-topic isolation, invalid input, retired-topic removal, pagination and Home JSON decoding regressions.
- Client and admin production builds passed.
- ESLint passed for the changed client components, stores, navigation, types and Telegram helper.
- Home Control tests passed (4 tests), including new interaction regressions for keeping local edits and updating a pristine draft when a new snapshot arrives.
- Chromium: topic follow persisted after reload; failed save preserved the confirmed state and retry recovered; search/clear/no-results and browser Back worked.
- Chromium: a Tenses practice entry reached a real question with `grammar` / `tenses` selected and practice mode active.
- Chromium: topic rankings received the Tenses filter; admin sessions survived reload; publishing a hidden Home section updated the client. Featured ordering, database-UUID category banner links and hiding every configurable section also passed. Temporary integration content was removed and the original Home configuration restored.
- English and Uzbek: Home, Topics and Topic Detail checked at 320, 390, 768 and 1280 pixels without horizontal overflow or untranslated keys. Keyboard focus was visible. No page runtime errors were recorded in these checks.

Local screenshots and browser run logs are in the ignored `logs/` directory. Run server checks with `npm run test:server`; build with `npm run build` and `npm run build:admin`.

## Review locally

Start or resume the stack with `npm run local:up`, then open `http://localhost:5200/#/home`. Local account instructions are in [LOCAL_WSL.md](../../../LOCAL_WSL.md).

Review Home → Topics → a topic → Follow → reload → Home. Search for Tenses, enter it, go back, then enter Practice and start the configured match. In admin Home Control, publish a section visibility/order change and check Home after returning to it.

## Following milestone

The core match journey now uses the same foundation; see [match delivery notes](../match/IMPLEMENTATION.md). [People and profile delivery](../people/IMPLEMENTATION.md) adds the actual social/profile screens, saved history summaries and friend challenge dialogs. [Rankings, current Season and Settings](../competition/IMPLEMENTATION.md) have also been delivered. The tournament journey has since been delivered; see [tournament implementation](../tournaments/IMPLEMENTATION.md). Activity has a working shared-style inbox; its completion/polish and account-entry refinement remain planned. XP, levels, titles and a full social feed/chat require additional backend work.

## Updated visual direction — September 5, 2026

The user's screenshot review replaced the initial soft styling with coral headers, Space Grotesk display type, square illustrated topic covers, a compact dark Home feature and dark Topic Detail. Topic actions now match the cover-left / stacked-actions-right reference. Admin-configured content and saved follows keep their existing behavior. Generated Tenses/Grammar covers supplement admin uploads; they do not constitute a complete art library.

Home, Topics and Topic Detail were checked in English and Uzbek at 320/390/768/1280px without horizontal overflow or page runtime errors. The relocated Rankings action was checked against the actual topic-filtered destination. See the [match correction validation](../match/IMPLEMENTATION.md#screenshot-led-visual-correction) and [asset provenance](../match/ASSETS.md).

## Compact Home and tournament entry — September 6, 2026

The current Home composition follows the supplied identity-and-topic screenshots with a coral toolbar, one flat dark identity/tournament area and white content below. A large Tournaments title, existing trophy illustration and direct action replace the small footer tournament shortcut. The complete entry is visible above the mobile bottom navigation even before scrolling.

Long play/rankings promotions, the decorative quote and the topic mosaic are removed. The empty followed-topic state uses one short sentence and Explore; configured Play and Rankings sections use compact action rows. Rankings appears in the footer only when its configured row is absent. Profile, Settings, Season, followed topics and current tournament ready/rejoin actions retain their destinations and behavior. Permanent tournament navigation remains available when all configurable sections are hidden or Home refresh fails; configured sections, banners and featured items retain admin order and visibility.

The entry has a brief entrance and restrained hover/press movement. Both system and in-app reduced-motion preferences suppress these transforms. English and Uzbek labels are included.

Verification: `logs/lobby-qa.log` and `logs/lobby-qa-report.json` cover both languages at 320/390/768/1280px, empty and populated followed topics, overflow and axe checks, navigation, configuration visibility/order, refresh failure/recovery and reduced motion. The controlled states change only browser read responses; server data is untouched. Client production build, scoped ESLint, 19 existing tournament store/socket tests and whitespace checks pass. Current screenshots are `logs/home-lobby-{en,uz}-{390,1280}.png`.
