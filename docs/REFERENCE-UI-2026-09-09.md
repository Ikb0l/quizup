# Reference UI delivery — September 9, 2026

The user asked for the supplied QuizUp images to govern the existing app's presentation, with larger portraits, stronger typography, consistent action colors and animated counters. Their latest instruction explicitly limits the work to existing UI and backend capabilities. This supersedes the intermediate blue palette and the earlier all-white People screen. Work remains local, solo and sequential; XP and VPS deployment remain paused.

## Delivered presentation

| Existing screen | Reference alignment |
|---|---|
| Shared discovery chrome | Solid coral headers, heavier self-hosted geometric lettering, consistent white navigation and coral central lightning action. |
| Home / My profile | Charcoal identity sections, larger white-framed portraits, open divided stat rows, brighter animated totals, followed-topic tiles. Existing tournament access remains prominent. |
| People | Purple browsing stage, large square portrait with stacked white frames, existing previous/next player controls, compact upper-right player menu, white action buttons with coral Play, green Follow and cyan Chat. Existing request/block/search states remain available. |
| Public profile | Existing photo cover with larger white portrait frame, real rank information and the same semantic action colors. |
| Topics | Denser square artwork rows, heavier labels, outlined See All controls, centered mosaic banner and white section dividers. Five tiles across on ordinary phones; four on the narrowest screens and wider arrangements on desktop. |
| Topic detail | Existing dark patterned hero, square artwork, white Play/Follow/Rankings controls in coral/green/purple and animated actual match/win/rating totals. |
| Play entry | Existing topic/subtopic and ranked/practice selection now uses a charcoal overlay, centered artwork, stronger topic title and a prominent white/coral start action. |
| Rankings | Stronger active filters, distinct medal colors and crown, clearer player/score typography, animated podium totals and a flat personal-position strip. |
| Search | Uzbekistan-only decorative map, larger city labels, differently colored player silhouettes, popping signals, radar waves/sweep and gold search status. Cancel remains available. |
| Introduction | Near-black opposing-player composition with vivid red (`#ff3344`) and blue (`#2687ff`) names, ratings, portrait borders and glows. White lightning seal with a red/blue divider. Countdown numbers bounce into place with dual glow waves and rotating light arcs; reduced-motion users retain static glows. The actual game countdown still controls timing. |
| Live question / reveal | Black/charcoal reference panel, larger white-bordered portraits, black tracks and cyan timer. Score/fill colors follow the lead: green leader, red trailing player, white on a tie, swapping when the lead changes. Realistic generated fire with heat distortion and a crown follows the leader. Bright green correct-answer cards and vivid red wrong-answer cards. Horizontal question counter removed; answer targets stay fixed. See [live arena delivery](LIVE-ARENA-2026-09-09.md). |
| Results | Black result background, visible finite confetti/halo celebration on an actual win, large geometric outcome, player scores beside portraits, green rematch, coral another-opponent and cyan review controls. Long scores resize to remain separate from portraits. |
| Season / Settings / Activity / Reports / Tournaments | Shared heading/action typography and colors apply to existing layouts. Season numerical totals animate when present. |

New motion follows app preferences, live changes to the OS reduced-motion preference and document visibility. Counter animation changes only the visual number; its accessible label exposes the actual total throughout. An interrupted counter resumes at the correct value. Search animation pauses while hidden. Existing chat message/sticker presentation, gameplay pacing and original gameplay sounds retain the earlier approved behavior. Live question/answer typography now follows the later arena delivery linked above. The inbox gestures and readability corrections below extend this delivery.

The reference Play label on a selected friend opens the existing challenge dialog; it does not start a match without the usual selection/confirmation. Chat is available under the existing mutual-friend rules. Menus still provide the existing report/block/remove actions.

## Follow-up corrections delivered in the same pass

The user added concrete corrections while this work was underway. Each is implemented, including the separate topic-picker screenshot supplied later.

| Request | Implemented behavior and evidence |
|---|---|
| Faint All / Unread / Archived labels | Compact 13px bold labels, dark unselected text and a solid coral selected state with white text. The user subsequently requested smaller chat and tournament tab text; list/detail/round tournament labels are also 13px. |
| “Mavzu tanlang” pale overlay | Both outgoing/incoming challenges have dark surfaces and readable topic selections. The separate Play picker now explicitly keeps hovered/focused rows dark and labels white; topic labels are 16px bold. Hover, focus and topic selection were exercised on the real local picker. |
| White player/block controls | Player-menu rows have distinct surfaces/borders; Block has a red treatment. Confirmations separate gray Cancel from red destructive actions. |
| Tournament/bracket color clarity | Compact bold 13px tabs; purple selected round; distinct ready/live/completed edges and live status; pale green winner row plus existing winner check; readable names/scores. No new tournament state or backend behavior. |
| Missing win effects | Fixed the negative stacking layer that concealed the original burst. A finite 48-piece confetti burst and expanding halo render above the black result background, below content. They never capture input; hidden tabs pause them and reduced motion stops animation. |
| Black player-versus-player background | Near-black `#030405` behind the red/blue portrait rings, white lightning seal and glowing countdown. |
| Chat row ellipsis | Removed the visible ellipsis. Holding a row opens the existing full menu; left swipe reveals Archive/Unarchive and Delete. Delete still opens the existing confirmation. Vertical movement cancels the hold. Ordinary taps, right-click, Shift+F10 and an accessible keyboard options control remain available. |
| Followers/following dialog | Stronger tabs, a neutral header, aligned player identities and compact green Follow/Following controls. Long names truncate within their own column; action text remains visible. The Uzbek saved-state label is now “Kuzatilmoqda”, separate from the “Kuzatilganlar” tab label. Existing follow actions, refresh and tab changes remain functional. |
| Long topic labels | Names and subtitles wrap within their own tile using overflow-wrap: anywhere and a 100% width limit. This fixes long slash-separated names and unbroken words drawing over adjacent tiles, preserving full text and the existing font sizes. |
| Topics tabs, final sizing correction | The user’s final preference restores the original .76rem size, spacing, colors and tap-target layout, with only font weight increased to 700. This supersedes the interim 13/14/15px sizing and is scoped to the Topics filters. |
| Settings/Season/Play icons | Settings uses the supplied two-gear composition; Season has a larger medal/laurel icon and exactly the existing Play/Rankings action-row layout. Play and trophy glyphs were strengthened. Season was checked in both languages at 320/390/768/1440px and still opens the existing season route. |

Screenshots for these checks are in ignored `logs/clarity-*` artifacts. Incoming-challenge and chat-gesture checks use local fixtures; no messages, challenges, blocks or deletions were sent to real players. Existing confirmation/store behavior is exercised, without adding server features.

## Scope and fidelity limits

This is alignment of the existing product with the supplied references. The app's name, topic artwork, actual player identities, actual statistics, translations and supported controls differ from the historical screenshots. Montserrat approximates the screenshot lettering; the original font has not been identified. No numeric pixel-equivalence claim or arbitrary “100% identical” score is made.

The user explicitly excluded adding backend features to fill reference gaps. This pass therefore does not add XP, levels, earned titles/achievement awards, unique-question completion progress, demographic/location filters or a community posting feed. Existing MMR and match records retain their actual meaning. Search pins are decorative signals, not geolocation claims. No server files, database migrations, new RPC contracts or VPS deployment were part of this pass.

## Verification

- Client unit/store tests: **90 passed** (`logs/clarity-client-tests.log`).
- Browser regressions: **30 passed**, including counter preferences/visibility, search motion, result review, visible/paused victory effects and inbox long-press/swipe/confirmation behavior (`logs/clarity-browser-tests.log`).
- English/Uzbek navigation: **110 checks passed**, across 11 routes at 320, 390, 667, 768 and 1440 pixels, followed by reload and page-error checks (`logs/clarity-navigation.log`).
- The three social action colors and control widths were checked in EN/UZ at 320/390 pixels. Reference Play opened and closed the existing challenge dialog (`logs/reference-social-check.log`). The friend relationship for this visual check was an in-page fixture; no friend mutation or message was sent.
- Result scores of 111, 4,500 and 15,000 were checked at 320 pixels for overlap with avatars and viewport overflow.
- Tournament bracket checks passed axe WCAG A/AA checks, no-overflow checks and round-selection/reload checks in EN/UZ at 320/390/768/1280px (`logs/clarity-tournament-qa.log`). This is targeted bracket coverage, not a claim that every screen received an axe audit.
- Follow-list layout and axe WCAG A/AA checks passed in EN/UZ at 320/390/667/1024px (`logs/clarity-follow-list.log`), with intercepted API requests to verify follow/unfollow, refresh and tab changes without writing real relationships. The existing follow-store regression suite also passed (`logs/clarity-follow-store-tests.log`).
- The Topics filters received a separate browser check after restoring their original size with bold weight. Earlier 48px/13–15px checks describe the superseded intermediate version. The follow-list checks cover its late presentation correction after the broad suites.
- The final Season row adjustment was separately checked at 320/390/768/1440px in EN/UZ after the broad suites.
- Long topic labels/subtitles passed width checks in shelves and grids in EN/UZ at 320/390/500/768px; the affected topic still opens its detail (`logs/topic-label-wrap-qa.log`). The original 149px text overflow in an 81px tile was reproduced before fixing it.
- Client build and lint passed. `git diff --check -- client` passed. A pre-existing whitespace finding in `server/src/main/mmr.ts` is outside this UI change.
- Real local-page captures cover Home, Topics, Topic Detail, Play, People, public/own profile, Rankings, Settings, Activity, Tournaments, Season and Reports. Introduction/search/game/review fixtures were captured at 320/390/667 pixels. Relevant images and scripts are ignored `logs/reference-*` and `logs/ui-direction-*` artifacts.

The later red/blue versus and glowing countdown polish passed layout and axe checks at 320×568, 390×844, 768×1024, 1280×900 and 844×390. The browser verified the animated 3→2→1 sequence, rotating arcs and reduced-motion fallback. Targeted component lint and the production client build passed. Evidence: ignored `logs/versus-bright-qa.log`, `logs/versus-bright-390.png` and `logs/versus-bright-build.log`. Animated rating totals now expose their stable value through screen-reader-only text instead of an unsupported label on a generic span.

Test fixtures establish layout and interaction coverage; they do not constitute a new live multiplayer reliability run. Earlier live multiplayer verification remains documented in the prior mobile and reliability records.

## Implementation entry points

- `client/src/styles/product-system.css`, `product-clarity.css`: palette, typography, reference surfaces, semantic actions, readable dialogs and tournament states.
- `client/src/components/chat/ConversationRow.tsx`, `styles/chat-inbox-gestures.css`: inbox hold/swipe controls with existing action callbacks.
- `client/src/components/game/MatchCelebration.tsx`, `styles/match-motion.css`: visible, finite and preference-aware victory effect.
- `client/src/styles/product-motion.css`, `home-lobby.css`, `match-introduction.css`, `search-motion.css`: existing-screen decoration and motion.
- `client/src/hooks/useMotionEnabled.ts`, `components/ui/AnimatedNumber.tsx`: shared preference/visibility handling and actual-value counters.
- `client/src/components/social/PlayerActions.tsx`, `FollowButton.tsx`: existing actions with reference labels/icons and color hooks.
- `client/src/styles/reference-fonts.css` and [font provenance](UI-FONT-ASSETS.md): self-hosted Montserrat subsets and license.

The working tree contains extensive earlier implementation. Preserve its existing modified and untracked files; do not reset/clean or interpret the entire Git diff as this visual pass.
