# Match journey delivery — 2026-09-05

Current continuation status and priorities: [session handoff](../../CONTINUE-HERE.md). Earlier sections retain historical implementation and test context.

The actual play chooser, search, opponent introduction, question, submitted answer, reveal, results, in-session answer review, leave confirmation, reconnect and stored-match resume now use the shared modern design. These replace the previous match components; the visual update extends beyond the discovery shell.

## Behavior delivered

- Ranked and practice enter the existing Nakama runtime through the visible topic actions and Play chooser. Topic/subtopic selection stays usable; practice has a solo layout.
- Count and time labels come from server data. The public category timer now describes the effective global admin timer used by ranked/practice, including its runtime upper bound, instead of an unused category timer. Existing server validation and scoring remain in force.
- Server countdown, time synchronization and reveal duration control play. The client does not spend the next question's clock waiting for decorative reveal animations. A missed reveal cannot hold the next server question behind an obsolete timer.
- Submissions carry match transport identity, question number and question ID. The server rejects stale round identities and repeated answers. Existing older clients/internal bot callers remain compatible; their missing optional identity fields cannot provide the same stale-round protection.
- Answer acknowledgements disclose that a player answered, not their chosen option. Correctness is released at reveal. The UI labels local submission as sent rather than claiming a server acknowledgement it has not received.
- Repeated reveals do not duplicate review entries or add points twice. A failed send from an earlier round cannot unlock the current answer. Events from another match are ignored.
- Two connected human players can request one rematch during the server's result grace period. Practice, tournaments, bots, departed opponents and expired offers use their applicable follow-up actions. Duplicate requests do not create another rematch.
- Player identities retain their full server names. A resumed practice match restores its mode, topic and live server clock. Search cancellation stops accepting concurrent match-found callbacks.
- Review includes explanations and reading passages available in this browser session.

## Verification

- Server suite: 115 passing tests, including stale answers, single scoring, private answer acknowledgements, rematch eligibility, both-player acceptance, duplicate requests, expiry/departure and the effective public timer.
- Client production build and targeted lint for the new match components/hooks pass.
- Two real local accounts completed a three-question ranked match and both entered the same fresh rematch. Practice completed and produced three review entries with zero ranked rating change. Surrender ended the match for the remaining player.
- A temporary category override was applied using the admin RPC and restored afterward. The chooser and runtime used that override; the timer matched the saved 56-second global admin setting.
- Reload/rejoin preserved a practice match's ID, round, solo mode and clock. An actual socket disconnect recovered to the same session. Ranked search cancellation returned to the topic.
- Browser state checks cover repeated reveals, stale acknowledgements, a late failed submission, a missed reveal, another match's event and a simultaneous cancel/match-found event.
- English and Uzbek layouts checked at 320, 390, 768 and 1280px, including long passages/options and 300-round progress, without horizontal overflow. Recovery contains keyboard focus; leave confirmation supports Escape. No page runtime errors occurred in these checks.

Local browser scripts, screenshots and run logs are in the ignored `logs/` directory (`match-journey*`, `match-presentation*`, `match-resume*`). Browser fixtures test unusual rendering/event sequences; the two-player, practice, rematch and reconnect runs use the real local backend.

## Review locally

Open `http://localhost:5200/#/topics/tenses`, choose Play this topic or Practice and start. Test the result/review and Back to topic actions. Use a second local account for a human rematch. `npm run local:up` starts the WSL stack when needed.

## Remaining scope

This delivers the core of milestone P3; it does **not** complete every P3 acceptance criterion or the overall screen plan. The friend challenge chooser/invitation has since been delivered in the [People/profile milestone](../people/IMPLEMENTATION.md). Tournament ready-check/rejoin presentation, question reporting into admin, persisted historical answer review and full cross-device review recovery still need work. Earlier questions are not reconstructed after a browser reload.

People/Friends, public and personal profiles and saved history summaries now have the planned visual redesign within the [documented social scope](../people/IMPLEMENTATION.md). [Rankings, current Season and Settings](../competition/IMPLEMENTATION.md) have since received their redesign. Tournaments have since received their redesign and reliability work. Activity has a working shared-style inbox; notification completion/polish and account-entry refinement remain planned. Community feed/chat, XP/levels/titles and durable historical question review require their own real backend capabilities.

## Screenshot-led visual correction

After the user's review, the first light, rounded match styling was replaced with the supplied screenshots' dark/coral identity. This is applied to the actual topic, chooser and match components. Home and Topics now also use coral chrome, straight topic tiles, sharper typography and a compact dark play feature.

- Topic Detail uses the cover-left / Play-Follow-Rankings-right composition, restrained line pattern and three actual record values.
- The introduction uses upper-left and lower-right identities separated by a lightning seal. Questions use a central circular timer and white answer panels. Results use prominent scores, circular portraits and a large outcome heading; long translations receive a smaller display size to avoid a dangling final letter on narrow phones.
- Original Tenses and English Grammar covers are stored as optimized WebP in the app. Admin uploads take precedence. Other subjects retain native symbols/initials. [Asset sources and generation briefs](ASSETS.md) document the files.
- Spectator results use neutral presentation and omit player-specific defeat/rematch encouragement.

### Validation of this correction

The client production build and targeted ESLint pass. Browser checks cover Home, Topics, Topic Detail, long questions/passages, intro, win/defeat/draw/practice results and recovery at 320/390/768/1280px in English and Uzbek. The measured discovery, question and results layouts have no horizontal overflow. The revised topic Rankings action opens the correct topic filter. No browser runtime errors occurred in successful runs.

Two actual local accounts completed the revised ranked flow, entered the same fresh rematch and exercised surrender. Solo practice completed with three review entries and no ranked rating change. The original category settings were restored. A first test run observed the old category count after applying the temporary override; a direct admin read confirmed that three was persisted, and subsequent public reads returned three. The test now waits for the effective category data before starting, allowing the existing 60-second server category cache to refresh. No server implementation was changed for this visual correction.

The principal text/control color pairs were calculated at 5.28:1 or better (minimum 4.5:1 for normal text). This is a targeted contrast and browser verification, not a claim of a complete app-wide accessibility audit.

Evidence is in ignored `logs/visual-*`, `logs/match-*` and `logs/category-propagation.log`. The saved screenshots with test-fixture player names/outcomes are layout checks; the `match-journey` captures use the real local backend. Remaining screen-family and backend limitations above still apply.

## R11 map → R08 introduction correction — September 6, 2026

The visible **Play → Start searching** action now opens the full-screen dark map from reference `8fd8c9eb-c6f9-4260-960f-de1e1c22502d.png`. A local country-outline SVG fills the viewport; a single gold search heading, elapsed time and Cancel sit at the bottom. Topic context remains compact at the top. The previous headline, explanatory paragraph, unknown rival card and repeated search labels have been removed.

The real `matched` event switches to a connecting state until the server supplies players. Both joining and countdown then use the same R08 composition from `58558241-9374-4ffd-9b80-9e7d25de2474 (1).png`: upper-left and lower-right circular portraits, full player names, actual MMR and a large central lightning seal with a full-width rule. The countdown comes directly from the server; no decorative minimum wait or additional match timer has been introduced. Missing photos use initials; levels, titles and countries are not invented.

New ranked and practice starts clear the previous match's players/opponent so that old identities cannot appear in the introduction. Practice displays a solo preparation/intro with practice-specific language. Spectators see actual match players. Leave and reconnect retain the existing overlays. Cancel remains available on the map, blocks repeated clicks during a pending operation, and can show a retry message if cancellation rejects or leaves the store searching.

The map's own-player marker is a decorative search indicator. The API has no live candidate map or geographical data, so recreating the screenshot's many geographically placed player pins remains dependent on that capability. See [map source and conversion](ASSETS.md).

### Verification

- Real local browser run: visible Play → Start searching → map → Cancel returned to the topic and cleared its queue ticket. A second search with two local accounts followed `searching → matched → countdown → question`, shared the same server match and rendered the actual opponent. A deliberately stale previous identity was cleared by the new search. The test then exercised surrender and the other account's result to leave no active test match.
- Real local practice entered its solo question, cleared a stale previous player, and returned to the topic through Leave. Its configured countdown is zero: server logs confirm immediate question start. The initial browser test incorrectly required the brief preparation screen to remain visible; phase logging confirmed `matched → question` with no runtime error. The corrected check respects zero countdown rather than adding a client delay.
- English and Uzbek, widths 320/390/768/1280: search, joining before identities, found opponent, server countdown, practice and spectator layouts had no horizontal overflow or axe WCAG A/AA violations. The 320 × 480 search state also exercised the broadened-category notice and keyboard cancellation.
- Controlled browser fixture: pending cancellation disables Cancel, repeated clicks make one request, a rejected cancellation shows a retry message, and retry returns to idle. This verifies the presentation contract; the Nakama adapter retains its existing best-effort ticket removal behavior.
- Reduced-motion preference disables the search animation. Intro Leave opens the existing confirmation and Escape returns to the match. Lighthouse accessibility snapshots score 100 for map, introduction and practice; no page runtime errors occurred in the completed runs.
- Client production build, targeted ESLint and `git diff --check` pass. No admin timing/category configuration was changed for this correction.

Evidence is in ignored `logs/search-qa.cjs`, `search-interactions.log`, `search-live.cjs`, `search-live.log`, `search-lighthouse-*.json` and `search-*.png`. Fixture portraits/names are layout evidence; `search-live-map-390.png` and `search-live-intro-390.png` show the actual local queue/match. The first broadening fixture incorrectly retained a specific match category; the corrected fixture follows the store's real broadening state and passed. The remaining scope earlier in this document still applies.


## Question, reveal and result refinement — September 6, 2026

The next screenshot pass now extends through the match itself. Question and answer typography, the opposing scores and circular timer follow the dark arena composition. Reveal feedback moves below the answer list, with reserved label space so the question and answers stay in place. The opponent's answer marker is shown only after the server reveal.

R12 now drives the result screen: gradient victory heading, colored winning/losing identities, lightning divider and green Rematch / coral Another opponent / blue Review actions. Performance details follow those primary actions. The first mobile viewport exposes all three actions in the verified common result fixture. Long translations/names remain scrollable and do not overflow horizontally.

The user requested animation during this work. The match now has question/answer entrances, selection/reveal feedback, authoritative score pulses, a brief victory burst, pending-rematch dots and opposing player entrances. All effects respect OS and app reduced-motion preferences and leave server timing in control. See the [motion specification and verification evidence](MOTION.md).

## Play experience and Uzbekistan search — September 6, 2026

The play picker is now one compact white sheet: topic artwork/name and Change, expandable subtopics, ranked/practice selection, actual rule chips and one start action. Repeated headings and promotional paragraphs are removed. The existing question/time configuration, topic selection and start handlers remain in force. Motion controls dialog entry/exit and a persistent mode indicator; focus moves to the selected topic when editing and returns to Change. Duplicate starts have a synchronous guard.

Search now uses the user's requested Uzbekistan-only simulated map. A local outline, labelled cities, gentle camera drift, scan and staggered pulses provide movement without fabricated player identities or real location tracking. The map has no pause/resume button, following the user’s preference; OS/app reduced motion and hidden tabs still stop movement. Queue cancel/failure and automatic topic broadening retain their actual states.

Game, round-introduction, score-trail and countdown behavior is described in [MOTION.md](MOTION.md); the new shared self-hosted font and map provenance are in [ASSETS.md](ASSETS.md). People/Rankings and tournament details use the same compact typography and white/coral treatment outside the charcoal game arena.

`logs/play-picker-ui-check.log` and `logs/uzbekistan-search-ui-check.log` cover 320/390/768 layouts, picker focus/mode/exit behavior, map movement, live motion preference changes, no overflow and no page exceptions. The map checks create no queue or match. Game and detail verification are recorded in their linked notes.

The final search control check in `logs/search-control-final.log` verifies that Cancel is the only button, the map moves, both motion preferences work, and hidden-tab movement stops. `logs/experience-entry-accessibility.log` covers the picker/map in EN/UZ at 320/390/768/1280 with no overflow or axe violations, and Lighthouse accessibility 100 for picker, map and introduction. The client production build and 19 existing tournament store/socket tests pass.

### Independent round pause

The final local setting is a 1000ms reveal pause with the 3-second match preparation and round cues retained. Admin → Game Settings → Flow Speed Presets → Time between rounds accepts 0–10 seconds; blank/Use preset restores the preset value. The optional `flowPacingProfiles.revealDelayMs` override applies to all modes, preserves zero and partial updates, and changes only reveal timing. New matches capture the value at creation. The local server was rebuilt/restarted with zero active matches and passed its healthcheck.

Server build and 41 focused settings/pacing tests pass; admin build/lint and 21 conversion, validation, draft and save/reload tests pass. Client build/lint, 19 existing store/socket tests, and animation checks at 0/120/320/700/1000ms pass. The earlier real practice/ranked/result/rematch/surrender run passed with Classic preparation. A subsequent full rerun stopped at a temporary question-count fixture mismatch before starting gameplay, and restored the original category setting; it is not evidence of live one-second round progression. The final one-second timing is supported by server match-loop tests, live resolved configuration and the admin field check in `logs/experience-final-settings-check.log`.

The standalone VPS deployment is complete: Classic presets for all modes and `flowPacingProfiles.revealDelayMs: 1000` were applied and verified. Production secrets and data were preserved. See [the deployment record](../../VPS-DEPLOYMENT-2026-09-06.md).
