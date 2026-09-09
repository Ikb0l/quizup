# People and profile delivery — 2026-09-05

Current continuation status and priorities: [session handoff](../../CONTINUE-HERE.md). Earlier sections retain historical implementation and test context.

The actual People, My Profile, friend challenge picker and incoming invitation components have been replaced with the screenshot-led dark/coral design. Public player profiles now have a dedicated route and public identity endpoint. [Design and scope](DESIGN.md) explain the relationship to the references.

Latest People correction (2026-09-06): the screen now uses white surfaces, coral controls and readable ink. Its compact circular featured portrait, previous/next controls and larger player rows retain the reference's identity-first structure. My Profile follows R15 rather than sharing the public cover; public details use a white lower section. [Reference evidence and limitations](../discovery/REFERENCE_COMPOSITION.md).

## People consistency update — 2026-09-06

`FriendsScreen.tsx` imports route-scoped `people-rankings.css`. Search, requests, blocking, referral actions, profile navigation and real player data remain intact. Selection and short entrance effects respect both system and app reduced motion. The shared stylesheet also aligns Rankings; it does not restyle other social screens.

Scoped ESLint and client TypeScript pass. Real-account browser checks covered English and Uzbek at 320, 768 and 1280px, search, keyboard player selection with retained focus, actions/Escape, profile Back with preserved search, and requests/blocked views. No overflow or runtime errors occurred. Axe reported zero violations; authenticated Lighthouse accessibility scored 100. OS and app reduced-motion settings both disabled entrance animation. These checks did not create friendships or substitute player identities.

Local evidence: `logs/people-rankings-qa.json`, `logs/people-rankings-interactions.json`, `logs/people-rankings-people-*.png` and `logs/people-rankings-lighthouse-people.json`.

## Delivered

- People: real friend/search results, featured portrait with previous/next controls, public profile entry, incoming/outgoing requests, block/unblock confirmations, activity and the existing referral link/code flow.
- My Profile: compact dark identity and three-stat strip above white followed topics, real portrait/name/rank, Topics/Overview/History, actual match/performance/rating values, followed topics, played-topic records, paginated saved match summaries and working name/avatar editing.
- Public profile: limited identity for strangers; permitted statistics and topic records for friends; friend/request/challenge/block actions; unavailable and failed-detail states. My Profile data remains isolated.
- Challenges: matching topic picker and incoming invitation presentation, real category selection, expiry countdown and existing accept/decline/match entry.
- Integration corrections: resolved profile overrides appear consistently in search; zero rating remains zero; cleared searches ignore late results; public profile requests ignore obsolete targets. Browser Back restores People search after a public-profile reload. Browser zoom is enabled again by removing the old restrictive viewport flags.

`get_player_profile` is an authenticated RPC with an explicit public field projection. It checks blocked relationships in either direction and disabled/missing users before reading identity fields, and fails closed when visibility cannot be checked. Existing detailed-profile/history authorization remains in force. No new SQL table or migration is required.

## Verification

- Server build and full suite: **120 passing tests**, including five new public-profile authorization/projection tests.
- Client production build and targeted ESLint: pass.
- Real local two-account browser journey: save/edit/reload identity, search, stranger profile, request acceptance, authorized friend statistics, challenge selection, incoming invitation, both users entering the same match, surrender, block in both directions and unblock. The original identity and relationship state were restored after verification.
- Direct RPC checks confirm strangers cannot use the detailed-profile endpoint and receive only the limited public identity fields. Blocked public-profile access is denied in both directions.
- English and Uzbek layouts at 320, 390, 768 and 1280px: My Profile, People, public profiles, edit/history dialogs and long names have no horizontal overflow. Keyboard focus containment and Escape were checked. Browser reload/Back restores the People query. Delayed-response checks cover cleared search, changed profile target and leaving a profile. Zero-MMR search data is preserved.
- Lighthouse accessibility: **100 for My Profile and 100 for People** in authenticated Chromium runs. These are page-level automated checks, not an app-wide accessibility certification.
- Successful browser runs recorded no page runtime errors.

Ignored local evidence: `logs/people-journey.cjs`, `logs/people-presentation.cjs`, `logs/people-accessibility.cjs`, their logs, `logs/social-*.png`, `logs/people-lighthouse-*.{html,json}`, `logs/people-server-tests.log`, `logs/people-client-build.log` and `logs/people-client-lint.log`. Real integration runs use the local backend; long names and delayed responses use explicit browser fixtures.

## Review locally

Open `http://localhost:5200/#/people` or `http://localhost:5200/#/profile`. Start the WSL stack with `npm run local:up` when needed. The existing local-login instructions remain in [LOCAL_WSL.md](../../../LOCAL_WSL.md).

Search for the other local test account, open its profile, send and accept a request in two sessions, then challenge an online friend. My Profile exposes Edit profile, played/followed topics and History. No stock photos are used as substitute player identities.

## Remaining scope

S35 still needs filtering and durable question-level historical review. S40 still needs the contextual player-report/moderator workflow. S36 progression and S38 filters remain extensions. Recommendations, shared-interest discovery, one-way social following and chat are not implemented. The common library cover has no upload/configuration UI.

Rankings, current Season and Settings have since received the [competition/Settings redesign](../competition/IMPLEMENTATION.md). Tournament screens and their reliability work have since been delivered. Activity has a working shared-style inbox; notification completion/polish and account-entry refinement remain planned. The overall screen plan and full P3/P4 acceptance criteria are not yet complete.
