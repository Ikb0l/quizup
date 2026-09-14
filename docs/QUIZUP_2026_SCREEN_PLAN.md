# QuizUp-inspired app: screen and implementation plan

Version: 2.0 · 2026-09-06 · Status: discovery, core match journey, People/profiles, Rankings/Season, Settings and tournament journey delivered within the scopes below; remaining screen families in progress

**Current handoff:** [Continue here](CONTINUE-HERE.md) records the deployed release, completed work, remaining priorities and verification limits. [Standalone VPS deployment](VPS-DEPLOYMENT-2026-09-14.md) records production and rollback. Older dated implementation paragraphs describe intermediate designs.

Latest correction: Plus Jakarta Sans is now the primary self-hosted font. People/Rankings use white/coral/ink; Home has a compact dark identity and prominent tournament action. The picker is compact, search uses the animated Uzbekistan simulation with Cancel only, and all modes use admin-configured 3-second preparation plus a 1000ms reveal override. Activity and account-entry/startup are now locally verified (September 8). Durable saved reviews, history filters, incorrect-only review and question/player reporting with administrative review are also locally verified. One-way player following is now locally verified. Mutual-friends-only direct chat is also locally verified, followed by the desktop/mobile messenger and reporting refinement, replies, gestures and 15-minute author edits/deletions; see the [polish record](PRODUCT-POLISH-2026-09-08.md). XP is paused for existing-feature polish. See the current handoff for evidence and limits.

Screenshot composition correction: Home / People / Play / Topics / Activity now follows the predominant supplied navigation. Own identity sits above white followed-topic tiles; Topics opens with illustrated collections; topic and public-profile content moves from dark identity stages to white lower sections; People retains the identity-led composition with the latest white/coral treatment. My Profile is reached from Home and Settings. The Activity tab uses the existing notification inbox, with community posts/chat still separate. See [reference-by-reference implementation and limitations](plans/discovery/REFERENCE_COMPOSITION.md).

Match presentation refinement: question/reveal positions now stay stable, R12 result actions use their green/coral/blue hierarchy, and the match flow has event-driven animation with reduced-motion support. See [motion and verification](plans/match/MOTION.md).

Match entry correction: the real Search action now opens the R11 map, followed by the R08 player introduction and server countdown. One search heading replaces the repeated text and unknown-rival cards. See [match delivery and map-data limitations](plans/match/IMPLEMENTATION.md).

Implementation progress: Home, searchable Topics, Topic Detail, persistent follows and five-item navigation are implemented. The real match chooser, search, introduction, question/reveal, results/rematch, in-session review and leave/recovery/resume screens share that design. People, My Profile, public profiles, saved history summaries, friend requests/blocking and friend challenge chooser/invitation now use the same visual direction. See [discovery](plans/discovery/IMPLEMENTATION.md), [match](plans/match/IMPLEMENTATION.md) and [People/profile delivery notes](plans/people/IMPLEMENTATION.md) for verified scope and limitations. Durable historical review, incorrect-only filtering and question reporting are locally verified (September 8). Player reporting is also delivered; full P4 remains in progress. See the [reporting record](REPORTS-2026-09-08.md).

Current profile/social scope: S33 has real profile editing, stats, followed topics and history; S34 has public identity with friend-authorized details; S35 has full archive filters/pagination and private original question reviews, with summary-only fallback for older games; S37/S39 expose existing friends/search/requests; S40 has block/unblock and player reporting with preserved context and moderator outcomes. One-way following is locally delivered; progression/titles, recommendations and People filters remain planned. See [historical review verification](HISTORY-2026-09-08.md) for delivered local scope. Current URLs are `#/profile`, `#/people` and `#/players/:userId`; the catalog's additional destination identities remain proposals.

Current competition/settings scope: S26 has real ranking scopes/periods, topic selection, pagination, self position and player links; S27 has the current season, rating/progress and standings; Settings has the existing functional preferences and account confirmations. R05/R15 govern the left-hand settings gear on Home/My Profile; search stays on the right. `#/rankings` serializes filter parameters; `#/season` and `#/settings` are reloadable. See [competition/Settings delivery](plans/competition/IMPLEMENTATION.md) for validation and remaining scope.

Tournament delivery: S28–S32 now use the competition visual system with real list filters, registration/withdrawal, event/round/player views, standings, readiness and recovery. Event, tab and selected-round URLs persist; tournament results return to their event without ordinary auto-queue. Server configuration remains authoritative, including a corrected JSONB bot-policy override parser. See [tournament implementation and verification](plans/tournaments/IMPLEMENTATION.md) for exact coverage and scope.

Social sequencing: the user agreed to implement chat, one-way following and missing social capabilities after the current core screens and flows are complete. Their planned placements remain in the design; published controls require working backend behavior.

Visual correction: the supplied screenshots now drive coral headers, dark topic/match surfaces, cover/action composition, circular portraits, the lightning versus divider and bold results. Self-hosted Plus Jakarta Sans and original Tenses/Grammar artwork replace the first playful presentation. Home/Topics chrome is aligned with this direction. See [updated art direction](plans/discovery/art-direction.md).

## 1. What we are building

Build the existing Beneficial Knowledge project into a modern QuizUp-inspired experience. Preserve topic identity, head-to-head competition, satisfying results, personal progress and meaningful player connections. Give it contemporary typography, artwork, spacing, surfaces and motion.

The user's screenshots are the primary visual reference. They are sufficient to start the design work. Further bulk image collection is not a prerequisite. APK layouts are supporting evidence for missing states. The supplied screenshots determine the visual direction.

Gameplay values such as question count, time, pacing, scoring and enabled modes must come from validated admin configuration. Old QuizUp values are examples, not acceptance criteria.

This document keeps the existing React/Vite client and admin, Nakama runtime and PostgreSQL data. The original planning stage changed no application screens; implementation now follows the milestones below.

### Scope at a glance

The main areas are account entry, Home, Topics, Topic Detail, Play, the match experience, Results/Review, Rankings, Seasons/Tournaments, My Profile, public profiles, People/Friends, History, Notifications and Settings.

The 51 entries below cover screen families, overlays and important states. Several share one page or component; the catalog is not a requirement to create 51 independent pages. Community posts, one-way following and chat were catalogued as social extensions. Following and mutual-friends-only text chat are now delivered locally. Community publishing remains a separate product decision.

### Confirmed direction versus proposals

| Item | Status | Consequence |
|---|---|---|
| Modern 2026 interpretation of QuizUp | User direction | Rework the visual language while preserving the recognisable game/social flows. |
| Admin-configurable gameplay | User direction | Render the effective server preset; avoid fixed historical round/time values. |
| Detailed plan before UI implementation | User direction; completed | This document guides the implementation now authorized by the user. |
| User screenshots as the main reference | User direction | Stop broad asset hunting; use the provided screens for composition and behavior. |
| Home / People / Play / Topics / Activity navigation | Corrected to the predominant supplied screenshots | My Profile opens from Home identity or Settings; rankings, seasons and tournaments remain accessible from Home. |
| Core quiz experience before full feed/chat | Proposed sequence | Design the whole system, then implement the core loop before the social extension. |
| One national mixed ranked queue | Proposal in the earlier brief; not inferred from screenshots | Resolve product policy explicitly before changing current category-based matchmaking. Both discovery and mode availability must follow the selected policy. |
| Topic follows, XP, levels and titles | Proposed functional additions supported by references | They require real persistence and progression rules; topic MMR does not substitute for them. |
| Historical gender/age/distance discovery filters | Reference evidence only | Expose only deliberately chosen filters backed by actual permitted data. |

## 2. Reference inventory

The images folder currently contains 19 PNG files with 16 unique images. Three files are exact duplicates. Some references depict different app versions/platforms; their navigation labels are not a single canonical specification.

Folder: C:\Users\IKBOLJ0N\Desktop\images

| Ref | Filename | What it contributes |
|---|---|---|
| R01 | [5fcd8a14-bc92-4c49-b338-2cd13f7898ea.png](../../../images/5fcd8a14-bc92-4c49-b338-2cd13f7898ea.png) | Topic discovery, illustrated topic identity and collection rows. |
| R02 | [83815d65-4f85-48a8-b5ab-a0511ff697b0.png](../../../images/83815d65-4f85-48a8-b5ab-a0511ff697b0.png) | Social feed, author/topic context and post actions. |
| R03 | [f4d1f387-a7eb-4d34-b493-813aaae032d7.png](../../../images/f4d1f387-a7eb-4d34-b493-813aaae032d7.png) | People discovery and Play/Follow/Chat actions. |
| R04 | [enhanced_screenshot_1.png](../../../images/enhanced_screenshot_1.png) | Geology detail: topic identity, play/follow/rankings and progress. |
| R05 | [enhanced_screenshot_2.png](../../../images/enhanced_screenshot_2.png) | Public profile, identity, titles and social actions. |
| R06 | [enhanced_screenshot_3.png](../../../images/enhanced_screenshot_3.png) | People-filter layout and interests. |
| R07 | [2e2e8f29-1903-40de-97fb-55d8dd160450.png](../../../images/2e2e8f29-1903-40de-97fb-55d8dd160450.png) | Larger filter reference; Apply/Cancel behavior. |
| R08 | [58558241-9374-4ffd-9b80-9e7d25de2474.png](../../../images/58558241-9374-4ffd-9b80-9e7d25de2474.png) | Opponent introduction / versus composition. |
| R09 | [631118ec-2118-46df-90da-ad4ef538042c.png](../../../images/631118ec-2118-46df-90da-ad4ef538042c.png) | Topic play sheet and friend/opponent selection. |
| R10 | [6b66f3f3-8584-4e87-985e-e7c0cac0e27d.png](../../../images/6b66f3f3-8584-4e87-985e-e7c0cac0e27d.png) | Another People discovery state. |
| R11 | [8fd8c9eb-c6f9-4260-960f-de1e1c22502d.png](../../../images/8fd8c9eb-c6f9-4260-960f-de1e1c22502d.png) | Full-screen opponent-search map, gold status and cancellation. |
| R12 | [921e53eb-6ee1-48b2-bd66-e0af470f328f.png](../../../images/921e53eb-6ee1-48b2-bd66-e0af470f328f.png) | Victory, rematch, another opponent and review. |
| R13 | [a2c3fe48-e1dc-4c5b-abf0-78fd4c9bc0ed.png](../../../images/a2c3fe48-e1dc-4c5b-abf0-78fd4c9bc0ed.png) | Curated topic collections and See All. |
| R14 | [c5d52571-af8d-4492-8834-bc0718027c16.png](../../../images/c5d52571-af8d-4492-8834-bc0718027c16.png) | Logos topic detail with progress and follow state. |
| R15 | [df18ee85-6b03-491a-8035-36893c14bfa9.png](../../../images/df18ee85-6b03-491a-8035-36893c14bfa9.png) | My profile and followed topics with per-topic levels. |
| R16 | [e661dfc2-5650-405c-a749-b0c836dc11cc.png](../../../images/e661dfc2-5650-405c-a749-b0c836dc11cc.png) | Topic discovery entry, updated topics and editorial rows. |

### How these screenshots become requirements

R01/R13/R16 define topic discovery and curated collections. R04/R14 define topic identity, play/follow/rankings and personal progress. R09 defines choosing how and whom to play. R11/R08/R12 define search → opponent introduction → outcome/rematch. R15 defines My Topics and personal identity. R03/R05/R10 define People and public profiles. R06/R07 define filter interaction. R02 defines the optional community feed.

Those relationships are the primary design evidence. Unshown states—such as loading, no opponent, submitting an answer, reconnecting and expired invitations—are derived functional requirements. Existing screens supply the project's rankings, tournaments, notifications and settings requirements. They do not need an unrelated old screenshot before they can be designed coherently.

The old pictures demonstrate purpose and hierarchy. Their exact margins, controls, colors, demographic filters and number of questions are not immutable specifications. Preserve the recognizable activity and modernize its presentation.

The APK was inspected as a secondary check for names/components. Its bulk asset gallery is not part of the visual brief, and APK-only shops, mystery boxes, television features and power-ups are not requirements for this project.
## 3. Navigation and screen hierarchy

Implemented mobile navigation: Home, People, Play, Topics, Activity. My Profile opens from Home identity or Settings, and keeps its direct URL. Play is a labelled destination, with a prominent action inside the screen. Home and Play both expose Rankings, Seasons and Tournaments so the existing competition features stay discoverable. Notifications use a consistent header entry. Messaging appears only when that feature is implemented.

On larger displays the same destinations remain in the centered bottom navigation; content uses wider shelves and grids. Gameplay retains a focused, bounded reading area. Browser and Telegram back behavior must share one explicit navigation model.

The typed navigation model currently supports Home, Topics/topic detail, People/public player, My Profile, Activity, Rankings with filters, Settings and Season. Search and collection state survive the topic/rankings return journey. Additional URL identities in the catalog remain destination proposals. Preserve the existing Telegram c_, t_ and o_live entry points.

```mermaid
flowchart TD
  Entry[Sign in / restore session] --> Home[Home]
  Home --> Topics[Topics and collections]
  Topics --> Topic[Topic detail]
  Topic --> Mode[Choose available play mode]
  Home --> Play[Play hub]
  Play --> Mode
  Mode --> Search[Opponent search or practice start]
  Search --> Intro[Opponent intro / countdown]
  Intro --> Question[Question]
  Question --> Locked[Answer submitted]
  Locked --> Reveal[Reveal and score]
  Reveal -->|next round| Question
  Reveal -->|match finished| Results[Results]
  Results --> Review[Round review / explanation / report]
  Results --> Rematch[Rematch negotiation]
  Rematch --> Intro
  Results --> Topic
  Home --> People[People / friends]
  People --> Profile[Public profile]
  Profile --> Invite[Friend challenge]
  Invite --> Intro
  Play --> Competition[Rankings / seasons / tournaments]
```

Back rules: closing a sheet returns to its parent; leaving a topic restores the discovery query/scroll position; returning from another user's profile restores the list; navigating during a match invokes the explicit leave policy. A stale notification/deep link opens an explanatory state and a useful destination.

## 4. Modern visual blueprint

The six flagship designs are Home, Topics, Topic Detail, Question/Reveal, Results and Public Profile. Develop them as one coherent set before expanding the component library. Final palette and font selection remain part of that design step; the brief's strict flat-only and blanket no-gradient rules are replaced by the principles below.

| Screen | Composition and hierarchy | Modern treatment |
|---|---|---|
| Home | Compact identity/header; resume when necessary; My Topics; curated discovery; one clear play action; event preview. | Generous but efficient spacing, clear section headings, meaningful topic art and real data. Admin determines optional content and order. |
| Topics | Search, collection rows, category navigation and an all-topics view. | Consistent tile artwork and title treatment; responsive grids; readable labels and useful category context. |
| Topic Detail | Topic hero; Play as primary action; Follow and Rankings as secondary; progress; About; community when enabled. | Distinct topic color/art within shared components; restrained depth; progress that communicates actual achievement. |
| Question / Reveal | Balanced player/score strip; timer and round progress; question/media; stable answer area. | High contrast, calm background, thumb-friendly answers, controlled transitions and clear non-color outcome cues. |
| Results | Outcome and scores first; real rating/XP changes; Rematch; Review; Another Opponent. | A short celebration with a clear action hierarchy; result comprehension remains immediate when motion is reduced. |
| Public Profile | Identity; relevant stats/titles; mutual topics when available; challenge/relationship actions; topic history. | Clear public/private distinction, coherent avatar/badge styling and compact social controls. |

Use topic artwork as the principal source of personality. Use tonal surfaces and selective depth to separate content. Motion should explain queue progress, answer locking, score changes and progression. Small sounds/haptics need independent controls. Avoid decorative movement behind questions.

Components to specify together: app shell/header/navigation, topic tile/row/hero, avatar and presence, player identity, match header/timer, answer button states, score delta, result summary, progress display, list row, sheet/dialog, search/filter, inline error, empty state, notification row and loading skeleton.

Every interactive component needs default, hover where applicable, focus, pressed, disabled, loading and error behavior. Answer controls additionally need selected/submitting/accepted/correct/incorrect/unanswered states. Published artwork must include suitable cropping and a fallback; production fonts and icons are chosen for this project.

## 5. Catalog

Phases are proposed delivery order: P1 foundation, P2 discovery/admin connection, P3 complete match loop, P4 profiles/progression/competition/settings, P5 separately scoped social work. An extension label means additional data/product work, not a working existing feature.

| ID | Screen/state family | Form | Phase |
|---|---|---|---|
| S01 | Startup and session recovery | system | P1 |
| S02 | Welcome, sign in and registration | screen group | P1 |
| S03 | Choose initial interests | screen | P2 |
| S04 | Home | screen | P2 |
| S05 | Topics discovery | screen | P2 |
| S06 | Collection and category listing | screen | P2 |
| S07 | Search | screen | P2 |
| S08 | Topic detail and About | screen + detail sheet | P2 |
| S09 | My Topics | screen or Home/Profile collection | P2 |
| S10 | Play hub | screen | P2 |
| S11 | Topic play and mode chooser | sheet | P2 |
| S12 | Choose a friend or opponent | sheet | P3 |
| S13 | Outgoing challenge | overlay | P3 |
| S14 | Incoming challenge | overlay | P3 |
| S15 | Opponent search | screen | P3 |
| S16 | Opponent introduction and countdown | screen states | P3 |
| S17 | Question | screen with content variants | P3 |
| S18 | Answer submission and waiting | question state | P3 |
| S19 | Answer reveal and score update | question state | P3 |
| S20 | Match result | screen | P3 |
| S21 | Round-by-round review | screen or full-height sheet | P3 |
| S22 | Explanation and question report | detail sheet + form | P3 |
| S23 | Rematch negotiation | result state or sheet | P3 |
| S24 | Disconnect, reconnect and resume | overlay group | P3 |
| S25 | Leave, unavailable match and failure | confirmation + recovery screen | P3 |
| S26 | Rankings | screen with scopes | P4 |
| S27 | Season and rank progress | screen | P4 |
| S28 | Tournament discovery | screen | P4 |
| S29 | Tournament detail and registration | screen | P4 |
| S30 | Tournament bracket and participant view | detail tab/view | P4 |
| S31 | Tournament waiting and ready check | overlay or lobby | P4 |
| S32 | Tournament outcome | screen or result variant | P4 |
| S33 | My profile | screen | P4 |
| S34 | Public player profile | screen | P4 |
| S35 | Match history and past-match detail | screen group | P4 |
| S36 | Topic progress, levels and titles | detail view + earned state | P4 extension |
| S37 | People and friends discovery | screen | P4 |
| S38 | People filters | sheet | P4 extension |
| S39 | Friends and requests | screen/tab + confirmations | P4 |
| S40 | Block and report a player | sheet + settings list | P4 |
| S41 | Notifications and activity inbox | screen | P4 |
| S42 | Settings | screen | P4 |
| S43 | Edit profile | screen or form sheet | P4 |
| S44 | Privacy and notification preferences | settings screens | P4 |
| S45 | Help, about and optional support/donation | screen group | P4 |
| S46 | Community feed | screen/tab | P5 decision |
| S47 | Post detail and comments | screen | P5 decision |
| S48 | Create/edit post and attachment preview | screen + sheet | P5 decision |
| S49 | Followers, following and mutual connections | screen group | P5 decision |
| S50 | Messages inbox | screen | P5 decision |
| S51 | Direct conversation | screen | P5 decision |

## 6. Detailed screen specifications

### S01 — Startup and session recovery

**Form / destination:** system; /. **Delivery:** P1.

**Screenshot basis:** No supplied screenshot of this screen. Preserve existing project behavior and use the shared visual system.

**Existing foundation:** AuthProvider, authStore, game recovery exist.

**Layout:** Branded loading mark; connection status; retry action only after failure.

**Actions:** Restore session and pending destination; resume active match when valid.

**Required states:** Loading; offline; expired session; maintenance; outdated client; removed deep-link destination.

**Data and backend:** Auth/session verification, client capabilities, active-match lookup. Never create a new match while recovery is unresolved.

**Admin ownership:** Maintenance copy and mode availability; client compatibility policy.

**Acceptance:** Reloading a valid session restores its destination; an expired session returns through login without losing the intended destination.

### S02 — Welcome, sign in and registration

**Form / destination:** screen group; /welcome, /login, /register. **Delivery:** P1.

**Screenshot basis:** No supplied screenshot of this screen. Preserve existing project behavior and use the shared visual system.

**Existing foundation:** LoginPage, Telegram and web auth exist.

**Layout:** Short value proposition; supported sign-in methods; focused form; language control; inline validation.

**Actions:** Sign in, register, validate referral, switch language, return to intended screen.

**Required states:** First visit; invalid credentials/referral; duplicate user; submitting; network failure; auth success.

**Data and backend:** Existing web_login, web_register, referral and Telegram flows. Password recovery needs a separate server contract before displaying that action.

**Admin ownership:** Referral eligibility; supported login methods; localized onboarding copy.

**Acceptance:** Both browser and Telegram entry work; repeated submits cannot create duplicate accounts or navigation loops.

### S03 — Choose initial interests

**Form / destination:** screen; /onboarding/topics. **Delivery:** P2.

**Screenshot basis:** R01, R13, R16 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** New screen; category fetch exists.

**Layout:** Search; selectable topic tiles; selection summary; Continue and Skip.

**Actions:** Choose available interests; save; skip; edit later through My Topics.

**Required states:** Loading; no playable topics; selected/unselected; save failure; returning user.

**Data and backend:** Persistent user-topic relation proposed; category IDs remain existing stable keys. Onboarding completion separate from having any follows.

**Admin ownership:** Curated starter collections and visibility.

**Acceptance:** Chosen topics persist across devices; Skip enters Home and never invents followed topics.

### S04 — Home

**Form / destination:** screen; /home. **Delivery:** P2.

**Screenshot basis:** R01, R13, R15, R16 — visible composition/action reference.

**Existing foundation:** HomeScreen exists; homeStore is not wired into its sections.

**Layout:** Greeting and real summary; resume card when needed; My Topics; admin-curated collections; Play entry; events preview.

**Actions:** Resume; open topic; open collection; quick play; open event; notifications.

**Required states:** New player; returning player; no followed topics; all optional sections hidden; partial fetch failure.

**Data and backend:** get_home_config plus profile/category data. Reconcile server/store payload mismatch and respect server section ordering and visibility.

**Admin ownership:** HomeControl: banners, sections, featured categories/events, scheduling; add collection definitions.

**Acceptance:** An admin hides/reorders a section and the player reflects it; real zero statistics stay zero; missing data is never replaced with fabricated activity.

### S05 — Topics discovery

**Form / destination:** screen; /topics. **Delivery:** P2.

**Screenshot basis:** R01, R13, R16 — visible composition/action reference.

**Existing foundation:** New dedicated screen; PlayMatchModal currently supplies category selection.

**Layout:** Search at top; curated collection rows; parent-category navigation; readable illustrated cards; Browse All.

**Actions:** Open topic; enter collection; filter category; search.

**Required states:** Loading skeleton; no topics; failed artwork; unavailable topic; stale catalog refresh.

**Data and backend:** get_categories plus new discovery/collection metadata; current API primarily exposes playable categories.

**Admin ownership:** Categories, collection ordering, visibility, artwork and translations.

**Acceptance:** Every tile resolves the correct stable category key; inactive content disappears after refresh; long EN/UZ titles remain readable.

### S06 — Collection and category listing

**Form / destination:** screen; /collections/:id, /topics/category/:key. **Delivery:** P2.

**Screenshot basis:** R13, R16 — visible composition/action reference.

**Existing foundation:** New view.

**Layout:** Collection title/description; filter or sort; topic grid/list; pagination as required.

**Actions:** Open topic; switch subcategory; return to same scroll position.

**Required states:** Empty collection; renamed/deleted category; no filter results; more loading.

**Data and backend:** Existing category parent/child hierarchy; proposed ordered collection membership.

**Admin ownership:** Create and schedule collections; select eligible topics; localize title/description.

**Acceptance:** A See All link displays exactly its configured collection; parent categories do not silently queue an unrelated child.

### S07 — Search

**Form / destination:** screen; /search?q=...&kind=topics. **Delivery:** P2.

**Screenshot basis:** R01, R03 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** Topic selection and friend search exist separately.

**Layout:** Search field; Topics and People scopes; recent local queries if useful; result count and result rows.

**Actions:** Search; clear; change scope; open topic/profile.

**Required states:** Initial; typing; loading; no results; failed fetch; stale response.

**Data and backend:** Categories for initial topic search; existing search_users for people. Unify UI, not unrelated permissions or datasets.

**Admin ownership:** Searchable content status; supported filters; optional curated suggestions.

**Acceptance:** A slow earlier request cannot replace newer results; closing a result returns to the same query and position.

### S08 — Topic detail and About

**Form / destination:** screen + detail sheet; /topics/:key. **Delivery:** P2.

**Screenshot basis:** R04, R14 — visible composition/action reference.

**Existing foundation:** New dedicated screen; category and topic ranking data exist.

**Layout:** Distinct topic artwork; title/description; primary Play; Follow; real personal progress; Rankings; About; optional community entry.

**Actions:** Open mode picker; follow/unfollow; inspect progress; open rankings; read About.

**Required states:** Unplayed; followed; no eligible questions; unavailable mode; artwork failure; follow failure; topic removed.

**Data and backend:** Combine category details, account topic relation and progress summary. Never derive XP/level or completion percent from MMR.

**Admin ownership:** Artwork, descriptions, playable modes, question eligibility, featured state; progression policy.

**Acceptance:** Following persists; unavailable play explains why; every statistic has a defined source; published topic edits become visible.

### S09 — My Topics

**Form / destination:** screen or Home/Profile collection; /my-topics. **Delivery:** P2.

**Screenshot basis:** R15 — visible composition/action reference.

**Existing foundation:** New persistent topic relation; profile categoryStats cover played topics only.

**Layout:** Followed topics; recent topics distinguished from followed; per-topic progress; browse action.

**Actions:** Open topic; sort; unfollow with undo where possible; browse.

**Required states:** No follows; follows without games; played but not followed; unavailable saved topic.

**Data and backend:** Proposed persistent follows plus existing history/category stats; those are separate relationships.

**Admin ownership:** Topic visibility; available sort options.

**Acceptance:** Playing a topic does not falsely imply following it; follows remain after a fresh login.

### S10 — Play hub

**Form / destination:** screen; /play. **Delivery:** P2.

**Screenshot basis:** R09 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** Existing Home actions and PlayMatchModal.

**Layout:** Ranked entry; practice/topic discovery; friend challenge; visible links to Rankings, Seasons and Tournaments.

**Actions:** Select an available mode; inspect its rules; enter rankings or event.

**Required states:** Mode disabled; active match; maintenance; not eligible; no playable content.

**Data and backend:** Server capability/config response. Mixed national versus topic ranked policy is a product decision, not a visual assumption.

**Admin ownership:** Enable modes; choose pools; entry eligibility; expose effective preset summary.

**Acceptance:** Every visible mode starts the advertised mode with server-resolved rules; existing competition features remain reachable.

### S11 — Topic play and mode chooser

**Form / destination:** sheet; /topics/:key/play. **Delivery:** P2.

**Screenshot basis:** R09 — visible composition/action reference.

**Existing foundation:** PlayMatchModal can be adapted.

**Layout:** Topic context; available play modes; effective rules summary; friend chooser entry.

**Actions:** Start ranked if enabled; start practice; choose friend; dismiss.

**Required states:** Loading rules; no eligible questions; disabled mode; request pending; start failed.

**Data and backend:** Existing startPractice/startSearching and category selections; new effective mode capabilities.

**Admin ownership:** Mode-specific settings and category overrides.

**Acceptance:** Changing a category override changes the displayed effective rules and the next created match; dismissal never starts a match.

### S12 — Choose a friend or opponent

**Form / destination:** sheet; /challenges/new?topic=:key. **Delivery:** P3.

**Screenshot basis:** R09 — visible composition/action reference.

**Existing foundation:** FriendsScreen challenge picker exists.

**Layout:** Topic context; friend search/list; presence and availability; clear Challenge action.

**Actions:** Choose friend; send one challenge; open profile.

**Required states:** No friends; no results; offline; busy; blocked; pending outgoing challenge.

**Data and backend:** Existing friends and challenge_friend; presence timestamps are not a guarantee of availability.

**Admin ownership:** Challenge eligibility, expiry and cooldown policy.

**Acceptance:** Rapid taps send one invitation; blocked/busy responses have a useful recovery action.

### S13 — Outgoing challenge

**Form / destination:** overlay; /challenges/:id/waiting. **Delivery:** P3.

**Screenshot basis:** R09 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** friendsStore pending outgoing state exists.

**Layout:** Opponent and topic; waiting state; server expiry; cancel/return behavior.

**Actions:** Cancel if server supports it; return to browsing; enter accepted match.

**Required states:** Pending; accepted; declined; expired; opponent busy; sender already in another match.

**Data and backend:** Existing challenge notifications; cancellation needs a real endpoint if exposed; unify client/server expiry.

**Admin ownership:** Expiry, cooldowns and eligibility.

**Acceptance:** Acceptance navigates both players into one match; stale or expired notifications cannot start another.

### S14 — Incoming challenge

**Form / destination:** overlay; challenge notification. **Delivery:** P3.

**Screenshot basis:** R09 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** ChallengeModal exists.

**Layout:** Challenger; topic/mode; relevant rules; expiry; Accept and Decline.

**Actions:** Accept once; decline; open challenger profile when safe.

**Required states:** Idle; accepting; expired; declined; already playing; unavailable sender.

**Data and backend:** Existing accept_challenge/decline_challenge and server match-claim checks.

**Admin ownership:** Challenge policy and notification defaults.

**Acceptance:** Two accept taps cannot create two joins; invitation expiring while visible updates without a dead Accept button.

### S15 — Opponent search

**Form / destination:** screen; active match flow: searching. **Delivery:** P3.

**Screenshot basis:** R11 — visible composition/action reference.

**Existing foundation:** SearchingScreen exists.

**Layout:** Topic/mode; animated search field; clear status; Cancel; fallback actions after server outcome.

**Actions:** Cancel queue; retry; choose practice after no opponent.

**Required states:** Searching; cancelling; opponent found; no opponent; connection failure.

**Data and backend:** Actual matchmaker state; optional bots only when policy allows and identity is represented honestly.

**Admin ownership:** Search timeout, matching pool and bot fallback policy.

**Acceptance:** Cancelling and matching concurrently leave exactly one authoritative outcome; decorative map pins never claim live users or exact locations.

### S16 — Opponent introduction and countdown

**Form / destination:** screen states; active match flow: countdown. **Delivery:** P3.

**Screenshot basis:** R08 — visible composition/action reference.

**Existing foundation:** CountdownScreen exists.

**Layout:** Two balanced player identities; topic; mode/rule context; readable countdown.

**Actions:** Proceed through server phase; leave using defined match policy.

**Required states:** Opponent found; waiting for readiness; counting down; disconnect; match invalidated.

**Data and backend:** Server match participants, phase and deadline.

**Admin ownership:** Intro/countdown pacing through preset.

**Acceptance:** Countdown duration follows the match snapshot; clients enter the same question despite different local clock offsets.

### S17 — Question

**Form / destination:** screen with content variants; active match flow: question. **Delivery:** P3.

**Screenshot basis:** R08, R12 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** QuestionScreen and passage layout exist.

**Layout:** Stable score/avatars; round progress; timer; question; image/audio/passage when applicable; answer controls.

**Actions:** Read; play permitted audio; select answer; access leave control.

**Required states:** Text; long text; image; image failure; audio blocked/loading; passage/vocabulary; slow question arrival.

**Data and backend:** Server question ID, round index, public payload and deadline. Correct answer stays server-side until reveal.

**Admin ownership:** Question type/content; count; timing; mode policy; media eligibility.

**Acceptance:** At narrow width and large text the question and answers remain usable; adding rounds needs no client layout/code change; media failure is explicit.

### S18 — Answer submission and waiting

**Form / destination:** question state; active match flow: submitted. **Delivery:** P3.

**Screenshot basis:** R08, R12 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** Question/game store feedback exists; protocol needs hardening.

**Layout:** Selected answer locked; sending/accepted status; timer or waiting explanation; opponent answered status without their choice.

**Actions:** Retry an unacknowledged command using the same identity when allowed.

**Required states:** Sending; acknowledged; timeout; duplicate acknowledgement; rejected stale round; disconnected.

**Data and backend:** Versioned match/round/question/command identity; server acknowledgement. Existing answerIndex-only path needs revision.

**Admin ownership:** Submission timing and timeout behavior belong to versioned match rules.

**Acceptance:** A delayed answer cannot apply to the next round; the opponent cannot infer the selected answer before reveal.

### S19 — Answer reveal and score update

**Form / destination:** question state; active match flow: reveal. **Delivery:** P3.

**Screenshot basis:** R08, R12 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** RevealScreen exists.

**Layout:** Correct answer plus non-color status; both player outcomes; points earned; updated totals; next transition.

**Actions:** Read reveal; continue according to configured flow.

**Required states:** Both correct; one correct; both wrong; no answer; tie timing; late reconnect.

**Data and backend:** One server reveal event and score breakdown. Fast correct responses must remain correct under the chosen fairness policy.

**Admin ownership:** Scoring model and reveal pacing; all effective values frozen for the match.

**Acceptance:** No correctness/choice leak before reveal; replaying an event cannot award points twice; reduced motion preserves the same information.

### S20 — Match result

**Form / destination:** screen; /matches/:id/result. **Delivery:** P3.

**Screenshot basis:** R12 — visible composition/action reference.

**Existing foundation:** ResultsScreen exists.

**Layout:** Outcome; both scores; meaningful rating/progress changes; primary Rematch; Another Opponent; Review.

**Actions:** Request rematch; queue another; review questions; open profile; return to topic.

**Required states:** Win; loss; draw; forfeit; practice; friend match; settlement pending; settlement failed/retried.

**Data and backend:** Persisted result and settlement status; do not display provisional rewards as committed.

**Admin ownership:** Scoring/reward and ranked eligibility policy; result action availability.

**Acceptance:** Reload preserves the same result and rewards; opponent departure does not remove review; practice/friend matches show only their real consequences.

### S21 — Round-by-round review

**Form / destination:** screen or full-height sheet; /matches/:id/review. **Delivery:** P3.

**Screenshot basis:** R12 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Delivered locally, September 8:** In-session and participant-only archived review share original question cards, explanation/report actions and incorrect-only filtering (including unanswered). Saved filtering precedes pagination. See [history](HISTORY-2026-09-08.md) and [reporting](REPORTS-2026-09-08.md).

**Layout:** Question rows; personal answer; correct answer after reveal; outcome and points; detail entry.

**Actions:** Filter incorrect; open explanation; report question; return to result.

**Required states:** All correct; unanswered; missing old detail; still-in-progress access denied.

**Data and backend:** Authorized persisted revealed-question review; historical match details need verification beyond summary history.

**Admin ownership:** Review/explanation availability and question report categories.

**Acceptance:** An old match opens from history without exposing unrevealed live questions or depending on transient gameStore state.

### S22 — Explanation and question report

**Form / destination:** detail sheet + form; /matches/:id/questions/:questionId. **Delivery:** P3.

**Screenshot basis:** R12 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Delivered locally, September 8:** Explanation content and a shared EN/UZ report form, server-authorized original context, idempotent receipts, My reports/status, configurable reasons and an audited admin queue. Missing explanations and summary-only legacy reviews remain explicit. See [reporting record](REPORTS-2026-09-08.md).

**Layout:** Question/explanation/source when provided; Report action; issue picker; optional note; success receipt.

**Actions:** Read explanation; submit report; close and return to same review row.

**Required states:** No explanation; invalid issue; sending; success; duplicate report; failed send.

**Data and backend:** Existing explanation content plus authenticated report submission validated against the participant’s original revealed archive; migration 053 persists reports and immutable context.

**Admin ownership:** Question editor; report reasons and moderation queue.

**Acceptance:** A report produces a reviewable admin item tied to the correct question version; failed submission remains editable.

### S23 — Rematch negotiation

**Form / destination:** result state or sheet; /matches/:id/rematch. **Delivery:** P3.

**Screenshot basis:** R12 — visible composition/action reference.

**Existing foundation:** gameStore rematch request/join/failure state exists.

**Layout:** Opponent; same topic/mode; request status; Another Opponent fallback.

**Actions:** Request; accept when applicable; cancel if supported; queue another.

**Required states:** Available; requested; mutual acceptance; rejected; expired; opponent left; join failure.

**Data and backend:** Existing rematch protocol; preserve one new match identity and correct mode policy.

**Admin ownership:** Rematch eligibility/cooldown and inherited/new effective rules policy.

**Acceptance:** Both players reach the same new match; an absent opponent never leaves an indefinite spinner.

### S24 — Disconnect, reconnect and resume

**Form / destination:** overlay group; active match recovery. **Delivery:** P3.

**Screenshot basis:** R11, R08, R12 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** ReconnectLeaveOverlay, ResumeMatchPopup, ActiveMatchPopup exist.

**Layout:** Connection status; match context; actionable Resume/Leave; outcome if match ended.

**Actions:** Reconnect; resume; leave; open finished result.

**Required states:** Temporary loss; backgrounded app; refresh; expired resume; opponent disconnected; server restart.

**Data and backend:** Authoritative phase snapshot, question/deadline and settled result. Client timer does not determine server scoring.

**Admin ownership:** Reconnect grace and abandonment policy.

**Acceptance:** Resuming during reveal or after settlement lands on the correct state with no duplicate scoring or second match.

### S25 — Leave, unavailable match and failure

**Form / destination:** confirmation + recovery screen; active match error/leave. **Delivery:** P3.

**Screenshot basis:** R11, R08, R12 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** ErrorScreen and leave overlays exist.

**Layout:** Plain consequence of leaving; confirm/cancel; useful error explanation; safe next action.

**Actions:** Continue match; confirm leave; retry eligible action; return to topic/home.

**Required states:** Before match; live ranked; practice; already ended; opponent gone; invalid/deleted match.

**Data and backend:** Server forfeit/cancel contract; structured error codes; no destructive action from a simple navigation retry.

**Admin ownership:** Forfeit/penalty policy and localized player messaging.

**Acceptance:** Cancel preserves the match; confirmation follows exactly the displayed policy; browser/Telegram Back cannot silently forfeit.

### S26 — Rankings

**Form / destination:** screen with scopes; /rankings?scope=global&topic=.... **Delivery:** P4.

**Screenshot basis:** R04, R14 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** LeaderboardScreen/store support global, friends and topic scopes plus timeframes.

**Layout:** Scope/timeframe controls; optional topic selector; ranked list; pinned current-player position.

**Actions:** Switch scope/timeframe; paginate; open public profile; see rank explanation.

**Required states:** Unranked; empty board; self outside page; tied scores; loading next page; changed query.

**Data and backend:** Existing get_leaderboard and rank tiers. Country/world semantics require an explicit server scope; do not relabel global data as country data.

**Admin ownership:** Available boards/timeframes, rank tiers, eligibility and season boundaries.

**Acceptance:** Topic selection queries that topic; pagination has no duplicate users; obsolete responses do not overwrite the current query.

### S27 — Season and rank progress

**Form / destination:** screen; /seasons/current. **Delivery:** P4.

**Screenshot basis:** No supplied screenshot of this screen. Preserve existing project behavior and use the shared visual system.

**Existing foundation:** SeasonScreen/seasonStore and admin Seasons/RankTiers exist.

**Layout:** Current season; dates/status; current rank; next threshold; standings entry; earned outcome.

**Actions:** Open rankings; read rules; inspect past outcome where data exists.

**Required states:** Upcoming; active; ended; unranked; reward pending; no season.

**Data and backend:** Existing season/rank contracts; prize/reward extensions need their own settlement contract.

**Admin ownership:** Season dates, tiers, eligible matches and configured rewards.

**Acceptance:** Visible dates/rank thresholds agree with admin and backend; an ended season never promises an unconfigured reward.

### S28 — Tournament discovery

**Form / destination:** screen; /tournaments. **Delivery:** P4.

**Screenshot basis:** No supplied screenshot of this screen. Preserve existing project behavior and use the shared visual system.

**Existing foundation:** TournamentsScreen exists.

**Layout:** Featured event; upcoming/live/completed filters; eligibility and start status on cards.

**Actions:** Open details; filter; see joined events.

**Required states:** No events; registration open/full/closed; live; cancelled; loading/error.

**Data and backend:** Existing tournament catalog and current-user participation.

**Admin ownership:** Tournaments and HomeControl featuring; schedule and visibility.

**Acceptance:** An event card and detail agree on state; closed registration cannot be presented as Join Now.

### S29 — Tournament detail and registration

**Form / destination:** screen; /tournaments/:id. **Delivery:** P4.

**Screenshot basis:** No supplied screenshot of this screen. Preserve existing project behavior and use the shared visual system.

**Existing foundation:** TournamentDetailScreen exists.

**Layout:** Event title; rules and format; schedule; entry eligibility; participant count; Join/Leave/Enter action.

**Actions:** Register; withdraw when allowed; inspect bracket; read rewards/rules.

**Required states:** Not eligible; full; registered; registration closed; live; paused; cancelled; action failed.

**Data and backend:** Existing tournament detail/registration contracts; capability response for allowed actions.

**Admin ownership:** Format, schedule, pool, participant cap, bot policy, rules and reward description.

**Acceptance:** Double registration is idempotent; displayed buttons reflect server eligibility; admin pause/cancel becomes visible.

### S30 — Tournament bracket and participant view

**Form / destination:** detail tab/view; /tournaments/:id/bracket. **Delivery:** P4.

**Screenshot basis:** No supplied screenshot of this screen. Preserve existing project behavior and use the shared visual system.

**Existing foundation:** Existing bracket components and tournament data.

**Layout:** Stage overview; current-player path; match rows; participants; current next action.

**Actions:** Navigate stages; inspect match; open profile; enter own match.

**Required states:** Not seeded; byes; pending match; no-show; disqualified; completed; paused.

**Data and backend:** Existing tournament state and progress snapshots; preserve supported formats rather than impose original QuizUp format.

**Admin ownership:** Seeding, format, moderation and tournament operation controls.

**Acceptance:** Bracket handles byes and long names on mobile; current-player action agrees with server and refreshes after advancement.

### S31 — Tournament waiting and ready check

**Form / destination:** overlay or lobby; /tournaments/:id/ready. **Delivery:** P4.

**Screenshot basis:** No supplied screenshot of this screen. Preserve existing project behavior and use the shared visual system.

**Existing foundation:** ReadyCheckOverlay and readiness RPCs exist.

**Layout:** Opponent/event; server start deadline; readiness status; Ready action; consequence of missing start.

**Actions:** Confirm ready; enter match; return according to policy.

**Required states:** Waiting opponent; ready; expired; no-show; paused; opponent replaced.

**Data and backend:** Existing tournament_ready_check and current tournament action; one match ownership path.

**Admin ownership:** Ready/no-show windows and substitution policy.

**Acceptance:** Two devices for one account cannot create conflicting readiness; pausing an event invalidates stale ready actions cleanly.

### S32 — Tournament outcome

**Form / destination:** screen or result variant; /tournaments/:id/results. **Delivery:** P4.

**Screenshot basis:** No supplied screenshot of this screen. Preserve existing project behavior and use the shared visual system.

**Existing foundation:** Tournament result/status foundations exist.

**Layout:** Final placing; bracket outcome; earned configured reward; next available event.

**Actions:** View final bracket; inspect own matches; return to events.

**Required states:** Advanced; eliminated; champion; cancelled; disqualified; reward pending/error.

**Data and backend:** Persisted tournament outcome; any cash qualification/payout workflow from the brief remains separately scoped.

**Admin ownership:** Outcome policy, reward definitions and audited result corrections.

**Acceptance:** Displayed placement survives refresh and agrees with final bracket; reward status describes actual backend state.

### S33 — My profile

**Form / destination:** screen; /me. **Delivery:** P4.

**Screenshot basis:** R15 — visible composition/action reference.

**Existing foundation:** ProfileScreen supports the current user.

**Layout:** Avatar/name; rating and real stats; My Topics; history; progression; edit/settings entry.

**Actions:** Edit; inspect topic; view history; open titles/settings; share supported profile link.

**Required states:** New player; missing avatar; no history; no follows; data failure.

**Data and backend:** Existing detailed profile plus proposed topic-follow and progression summaries. Keep private fields out of public variants.

**Admin ownership:** Rank/progression definitions; profile field policy.

**Acceptance:** Current-user statistics match backend after a match; empty values use explicit empty states; never infer titles from unrelated ratings.

### S34 — Public player profile

**Form / destination:** screen; /players/:userId. **Delivery:** P4.

**Screenshot basis:** R05, R10 — visible composition/action reference.

**Existing foundation:** New screen; get_detailed_profile(userId) exists; Friends currently opens an options dialog.

**Layout:** Public identity; relevant stats; mutual topics when supported; challenge/add-friend actions; report/block menu.

**Actions:** Challenge; add friend; open topic; view permitted history; block/report; message a mutual friend.

**Required states:** Self; friend; request pending; stranger; blocked; private; deleted; unavailable.

**Data and backend:** Dedicated user-keyed profile state; verify public-field authorization and block/privacy filtering. Do not overwrite the self-profile store.

**Admin ownership:** Discoverability/profile-field policy; moderation.

**Acceptance:** Opening another player never replaces My Profile data; blocked/private records expose only allowed information; every social button is backed by a real action.

### S35 — Match history and past-match detail

**Form / destination:** screen group; /me/history, /matches/:id. **Delivery:** P4.

**Screenshot basis:** R12, R15 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** History summary exists; durable past-question review needs verification.

**Layout:** Filterable chronological matches; opponent/topic/outcome; score/rating change; detail/review entry.

**Actions:** Filter; paginate; open opponent; inspect match.

**Required states:** No matches; old summary-only record; removed content; loading more; access denied.

**Data and backend:** get_match_history and authorized match-detail/review read model. Historical summary alone cannot reconstruct every question.

**Admin ownership:** History availability/retention; administrative match investigations.

**Acceptance:** A historical match remains readable after a new session; missing question detail is explained without fabricating a replay.

### S36 — Topic progress, levels and titles

**Form / destination:** detail view + earned state; /me/progress, /me/titles. **Delivery:** P4 extension.

**Screenshot basis:** R04, R05, R14, R15 — visible composition/action reference.

**Existing foundation:** New progression system; topic MMR exists; old achievements are cleaned at server startup.

**Layout:** Progress overview; topic level/XP if enabled; earned/locked titles; criterion explanation; equip action.

**Actions:** Inspect progress; choose earned title; open topic.

**Required states:** Unplayed; progress earned; level up; locked title; already equipped; rules updated.

**Data and backend:** New authoritative progress/award ledger and equipped title. Current startup achievement cleanup must be reconciled before any revival.

**Admin ownership:** XP/level thresholds; title criteria/artwork; qualifying modes; publication/versioning.

**Acceptance:** A replayed match result cannot unlock/award twice; only earned titles can be equipped; MMR and XP remain separate.

### S37 — People and friends discovery

**Form / destination:** screen; /people. **Delivery:** P4.

**Screenshot basis:** R03, R10 — visible composition/action reference.

**Existing foundation:** FriendsScreen provides friends, search, requests and activity; broad discovery is new.

**Layout:** Friends and Discover tabs; useful player cards with identity, shared interests and challenge action; search.

**Actions:** Open profile; challenge; add friend; apply supported filters.

**Required states:** No friends; no suggestions; private account; busy/offline; suggestions failed.

**Data and backend:** Existing friends/search as first slice; real recommendations require a proposed discovery query and visibility rules.

**Admin ownership:** Discovery availability, eligibility and relationship policy.

**Acceptance:** Friend search works without recommendation data; recommendations never consist of invented profiles or presence.

### S38 — People filters

**Form / destination:** sheet; /people/filters. **Delivery:** P4 extension.

**Screenshot basis:** R06, R07 — visible composition/action reference.

**Existing foundation:** New filters; existing data supports only part of the reference.

**Layout:** Topic interests; supported language/region/availability filters; active-filter summary; Apply/Reset.

**Actions:** Select; apply; reset; cancel without committing draft changes.

**Required states:** No filters; multi-select; no results; unsupported field.

**Data and backend:** Only expose filters supported by stored, permitted data and server queries. Historical age/gender/distance filters are reference evidence, not assumed requirements.

**Admin ownership:** Which filters are enabled; allowed region/language choices.

**Acceptance:** Apply changes actual results; Cancel preserves old filters; unsupported demographic/location controls are absent.

### S39 — Friends and requests

**Form / destination:** screen/tab + confirmations; /people/friends, /people/requests. **Delivery:** P4.

**Screenshot basis:** R03, R09, R10 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** Existing FriendsScreen and RPCs.

**Layout:** Friend list; requests in/out; presence; search; request actions; remove confirmation.

**Actions:** Send/accept/decline request; challenge; remove friend.

**Required states:** Empty; pending; accepted elsewhere; blocked; removed; duplicate request.

**Data and backend:** Existing mutual friendship model. Nakama followUsers is presence subscription, not persistent social following.

**Admin ownership:** Friend/challenge limits and eligibility.

**Acceptance:** Accepting on one device updates the other; a mutual friendship is never labeled as a one-way follower relationship.

### S40 — Block and report a player

**Form / destination:** sheet + settings list; /settings/blocked, player action sheet. **Delivery:** P4.

**Screenshot basis:** R03, R05 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Delivered locally, September 8:** Block/unblock plus profile, opponent-history and blocked-list report actions, bounded reasons/notes, durable target snapshots, My reports/status and private administrative review. Deleted-target behavior and blocked challenges passed real browser checks. See [reporting record](REPORTS-2026-09-08.md).

**Layout:** Target identity; explanation; report reasons; block action; blocked users list.

**Actions:** Block; submit report; unblock with confirmation.

**Required states:** Blocked; already blocked; report pending/success/failure; target gone.

**Data and backend:** Existing block_user/unblock_user/get_blocked_users plus authenticated contextual moderation reports, private owner receipts and capability-protected review with atomic audits.

**Admin ownership:** Report reasons, moderator queue/actions and audit.

**Acceptance:** Blocked players cannot continue direct challenges; submitted reports appear for moderators with the target/context preserved.

### S41 — Notifications and activity inbox

**Form / destination:** screen; /notifications. **Delivery:** P4.

**Screenshot basis:** R01, R02 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** NotificationsScreen and friend activity exist.

**Layout:** Unread/all grouping; actionable challenge/event rows; ordinary updates; preferences entry.

**Actions:** Open destination; accept/decline live invitation; mark read; refresh.

**Required states:** Empty; unread; read; expired action; deleted destination; offline.

**Data and backend:** Existing notifications and preferences; distinguish system inbox from a future user-authored social feed.

**Admin ownership:** Notification types, campaign eligibility and defaults.

**Acceptance:** Old notifications never perform expired actions; badge counts/read status update consistently; preference choices persist.

### S42 — Settings

**Form / destination:** screen; /settings. **Delivery:** P4.

**Screenshot basis:** R15 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** SettingsScreen/settingsStore exist.

**Layout:** Account; language; sound/music/haptics when supported; appearance/accessibility; privacy; notification preferences; help; logout.

**Actions:** Change preference; open detail; sign out.

**Required states:** Saved; saving; unsupported device capability; save failure; signed out.

**Data and backend:** Existing settings plus any new theme/privacy fields. Respect browser audio and Telegram platform adapters.

**Admin ownership:** Supported languages/themes and feature capabilities; personal preferences stay user-controlled.

**Acceptance:** Settings persist at their documented scope; unsupported haptics do not show a working-looking toggle; logout clears private account state.

### S43 — Edit profile

**Form / destination:** screen or form sheet; /settings/profile. **Delivery:** P4.

**Screenshot basis:** R05, R15 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** Profile update exists; full field/media flow needs extension.

**Layout:** Avatar; display name; allowed bio/title/location fields; Save/Cancel; field validation.

**Actions:** Edit; choose permitted avatar/media; save; discard.

**Required states:** Clean; dirty; invalid; saving; upload failed; save conflict.

**Data and backend:** Existing update_profile; media upload/storage and extra fields require contracts. A URL field is not a full upload system.

**Admin ownership:** Allowed fields and lengths; avatar options; moderation policy.

**Acceptance:** Failed save preserves edits; saving another screen cannot overwrite them; only supported fields are displayed.

### S44 — Privacy and notification preferences

**Form / destination:** settings screens; /settings/privacy, /settings/notifications. **Delivery:** P4.

**Screenshot basis:** R05 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** Notification preference APIs exist; full profile/chat privacy is new.

**Layout:** Discoverability; visible presence/region where supported; challenge permissions; granular notification preferences; blocked users entry.

**Actions:** Change preference; inspect effect; manage blocked users.

**Required states:** Public/private; friends-only; no browser permission; denied notification permission; saving/error.

**Data and backend:** Server-enforced privacy and notification settings; future chat/follow enforcement must consume the same policy.

**Admin ownership:** Supported privacy choices; default notification policy.

**Acceptance:** A private-profile choice affects API responses and discovery; browser permission denial is distinguished from the app's notification switch.

### S45 — Help, about and optional support/donation

**Form / destination:** screen group; /help, /about, /support. **Delivery:** P4.

**Screenshot basis:** No supplied screenshot of this screen. Preserve existing project behavior and use the shared visual system.

**Existing foundation:** DonateScreen and payment APIs exist; unified help/about may be new.

**Layout:** Game rules sourced from active configuration; support entry; app info; optional donation offer with clear state.

**Actions:** Read rules; open support; choose donation if enabled; return.

**Required states:** No provider/platform support; pending payment; success; cancelled/failed payment.

**Data and backend:** Existing donation/Stars contracts, separately verified before displaying an active payment action; rule summaries use current config.

**Admin ownership:** Support links/copy; donation availability and packages.

**Acceptance:** Changing gameplay rules updates help summaries; only verified payment status is shown as completed; support remains reachable.

### S46 — Community feed

**Form / destination:** screen/tab; /community, /topics/:key/community. **Delivery:** P5 decision.

**Screenshot basis:** R02, R04, R14 — visible composition/action reference.

**Existing foundation:** New product backend and UI; friend activity is not a post feed.

**Layout:** Following/topic scope; post cards with author/context; reactions/comments; compose entry; pagination.

**Actions:** Open post/profile/topic; react; compose; report/hide.

**Required states:** Empty; text/image posts; removed/moderated post; loading more; offline; blocked author.

**Data and backend:** New post/feed/reaction model and ranking/pagination contracts; notifications and moderation integration.

**Admin ownership:** Community feature flag, topic posting permissions, limits and moderation.

**Acceptance:** A post created by one account appears to permitted readers; reaction retries are idempotent; removed/blocked content follows policy.

### S47 — Post detail and comments

**Form / destination:** screen; /posts/:id. **Delivery:** P5 decision.

**Screenshot basis:** R02 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** New.

**Layout:** Full post; reaction summary; comments/replies; composer; overflow actions.

**Actions:** Comment/reply; react; delete own content; report; open author.

**Required states:** No comments; deleted parent; hidden comment; sending/error; blocked author.

**Data and backend:** New post/comments APIs with ownership, visibility and cursor pagination.

**Admin ownership:** Comment policy, limits, reports/moderation.

**Acceptance:** Duplicate submits do not create duplicate comments; deleting a post produces a useful destination for old notification links.

### S48 — Create/edit post and attachment preview

**Form / destination:** screen + sheet; /posts/new, /posts/:id/edit. **Delivery:** P5 decision.

**Screenshot basis:** R02 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** New.

**Layout:** Author/topic destination; text field; optional image preview; Publish; discard confirmation.

**Actions:** Choose destination; attach/remove media; save/publish; discard.

**Required states:** Draft; invalid content; upload pending/failed; publishing; rejected; success.

**Data and backend:** New posting/media pipeline and edit authorization; drafts are separate from published objects.

**Admin ownership:** Allowed destinations/media/limits and review policy.

**Acceptance:** Failed upload cannot publish a broken attachment; retry creates one post; navigation protects a nonempty draft.

### S49 — Followers, following and mutual connections

**Form / destination:** screen group; /players/:id/followers, /players/:id/following. **Delivery:** P5 decision.

**Screenshot basis:** R02, R05, R15 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Delivered locally, September 8:** Directed follows, profile/People counts, paginated follower/following sheets, idempotent mutations and block integration. Authenticated viewers follow the existing public-profile visibility boundary. Private follow requests and mutual-connection discovery remain extensions. See the [next-feature roadmap](NEXT-FEATURES-2026-09-08.md).

**Layout:** Relationship list; privacy/pending state; search where needed; profile entry.

**Actions:** Follow/unfollow; request access if private; inspect mutual connections.

**Required states:** Empty; private; pending; blocked; paginating.

**Data and backend:** New directed follow relation if chosen; explicitly coexist with or migrate mutual friendship. Presence subscriptions are not this relation.

**Admin ownership:** Following/private-request policy and visibility.

**Acceptance:** Counts and relationship lists agree across sessions; blocking invalidates follows/requests according to documented policy.

### S50 — Messages inbox

**Form / destination:** screen; `#/messages`. **Delivery:** locally implemented and verified September 8; see [direct chat](DIRECT-CHAT-2026-09-08.md).

**Screenshot basis:** R01, R02, R03 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** Durable participant-only chat RPCs and SQL persistence are now implemented. Native channels are denied to prevent permission bypass.

**Layout:** Responsive desktop sidebar/thread and mobile inbox/thread; conversation previews, dates and unread counts; server-backed participant search; New message friend picker.

**Actions:** Search the inbox, open a conversation, start permitted chat through the friend picker, retry failed loading. Mute/archive are not implemented.

**Required states:** No messages; unread; blocked/deleted participant; loading/error. Mutual friendship is required; there is no separate message-request flow in v1.

**Data and backend:** Authorized chat RPCs, ordered durable messages, account-bound cursor paging and monotonic read acknowledgements are implemented. Transient refresh signals plus reconnect/focus/periodic catch-up synchronize sessions.

**Admin ownership:** Who can message; requests/limits; availability and moderation.

**Acceptance:** Unread counts reconcile after reading on another device; blocked senders cannot bypass policy by creating another channel.

### S51 — Direct conversation

**Form / destination:** screen; `#/messages/:peerId`. **Delivery:** locally implemented and verified September 8; see [direct chat](DIRECT-CHAT-2026-09-08.md).

**Screenshot basis:** R03, R05, R10 — entry/action or adjacent-flow reference; this full screen/state is not shown.

**Existing foundation:** Implemented participant-only text chat with durable history and message reports.

**Layout:** Participant header; grouped incoming/outgoing bubbles, date separators, sent/edited states, reply quotes, growing composer and contextual action menu.

**Actions:** Send; stable retry; load history; swipe to reply; long-press/right-click or use the actions button; copy; edit/delete authored messages within 15 minutes for both participants; open profile; report/block.

**Required states:** Sending; sent; failed; offline; older history; reply; editing with preserved ordinary draft; expired edit/delete window; stale version; confirmed deletion/tombstone; blocked/deleted participant; denied permission.

**Data and backend:** Authenticated participant RPCs, atomic permission/sequence/save and author/version/deadline mutation checks, stable request IDs, revision catch-up for older edits, dynamic reply quotes and immutable reported evidence. Native channel access is denied. Migrations 055 and 056 are required.

**Admin ownership:** Report capabilities and audited bounded message context are implemented. V1 has fixed server limits, text-only content and retained participant history; there is no chat policy configuration screen yet.

**Acceptance:** Reconnect does not duplicate messages; send status matches server acknowledgement; private messages cannot be read by another account.

## 7. Backend and admin contracts

### Gameplay configuration

Use a server-resolved effective preset for each new match. Store its version and resolved rules on that match so a later admin change affects the next eligible match rather than changing an ongoing one. Validate values and cross-field constraints on the server, show a preview before publishing, and retain an audit record and rollback target.

Existing admin controls cover normal/vocabulary question counts, time per question, flow pacing presets and tournament bot policy. Extend the schema where scoring, other mode availability, challenge expiry/cooldowns, progression and reconnect policy need admin control. Do not replace these with hardcoded values in the redesigned components.

| Admin area | Existing foundation | Required result |
|---|---|---|
| Topics and artwork | CategoriesPage, QuestionsPage, QuestionEditPage | Stable category keys; title/description translations; art; hierarchy; visibility; eligible question pool; per-topic overrides. New collection/art fields need validated persistence. |
| Home and discovery | HomeControlPage, get_home_config | Render scheduled banners, configured ordering and actual visible sections. Add curated collections when needed. Resolve API/store field differences and hidden-section behavior before integration. |
| Gameplay and matchmaking | GameSettingsPage and game-settings.ts | Mode-specific effective presets, scoring, count/time/pacing, queue policy, bots, challenge/reconnect rules and explicit scope of each change. |
| Progression and identity | RankTiers/Seasons and topic MMR only partially overlap | Separate topic XP/level definitions, unlock criteria, title artwork/equipping and award history. These are new progression capabilities. |
| Events | TournamentsPage/TournamentDetailPage, SeasonsPage | Preserve existing event operations; expose accurate status, eligibility, bracket, ready checks and outcomes in the player UI. |
| Reports and community | User bans/audit and question editor | Question/player/message report queues with original context are implemented, including audited chat excerpts. Posts/comments still require publishing permissions, moderation and limits. |
| Feature availability and help | Existing configuration/settings surfaces | One capability contract controls visible player actions and server eligibility; localized help summaries reflect the published rules. |

### Data that must not be confused

| Concept | Proposed meaning and source |
|---|---|
| Topic follow | A persistent account-to-topic relation. It is independent of having played that topic. |
| Friendship | The project's existing mutual relationship with requests and acceptance. |
| Player follow | Optional directed relationship for the social extension. It is not Nakama's presence followUsers subscription. |
| Rating / MMR | Competitive skill estimate from eligible matches; retain existing rating semantics until deliberately changed. |
| Topic XP / level | Separate progression derived from configured eligible activity and an authoritative award ledger. Never manufacture level from MMR. |
| Questions explored | Distinct eligible question identities seen/attempted, under a documented rule. Raw answer-event count is insufficient. |
| Questions answered correctly | Distinct eligible question identities answered correctly. Keep separate from explored questions; use an explicit denominator/catalog version for percentages. |
| Title / badge | An earned configured achievement with its criterion and award record. Equipping requires ownership. |
| Presence | Observed online/last-active information with server timestamps; not an invented live-player count. |
| Match result | Persisted authoritative outcome. Provisional display, committed rating changes and optional XP awards must be distinguishable. |

New entities, if the corresponding feature is selected: user_topic_follows; ordered topic collections; per-user/topic progress; progression definitions and award ledger; equipped titles; contextual question/player reports. Social extension entities include directed player follows, posts, reactions, comments, conversation permissions and delivery/read state. These are logical contracts, not instructions to blindly create duplicate tables where a current domain can already serve them.

### Concrete integration issues found

1. HomeScreen currently contains fallback player statistics and does not render homeStore's configured sections. Replace fallbacks with accurate empty/loading states and connect the real configuration.
2. get_home_config and homeStore do not agree fully on featured-item fields and section visibility. Define one validated boundary contract; preserve backend order and treat only returned/enabled sections as visible according to that contract.
3. Categories use existing stable category keys at the player boundary, with parent/child conversion in rpc-core.ts. New routes, follows and collection membership must resolve those identifiers consistently.
4. get_detailed_profile accepts userId, but the current profile screen and store are centered on the signed-in user. Public profiles need user-keyed state and a review of public/private fields.
5. Existing topic stats describe rating and match history, not XP, titles or unique-question completion. New progress UI requires a real read model and settlement path.
6. Server startup currently removes deprecated achievement records. Reconcile that cleanup through a deliberate migration before adding any new achievement system; do not place fresh awards where startup will delete them.
7. Match answer handling needs round/question/command identity, acknowledgement and hidden opponent choices before reveal. The current answerIndex-only path and early choice broadcast cannot support the intended trustworthy multiplayer behavior.
8. Results/rematches already have useful foundations. Preserve and validate them through duplicate events, refresh, opponent departure and changed admin settings instead of rebuilding a disconnected demo flow.

## 8. Delivery sequence and completion criteria

| Stage | Work | Concrete completion evidence |
|---|---|---|
| P0 — reference and screen plan | This document and supplied screenshot mapping. | Every proposed destination/state is cataloged with current foundation, actions, data, admin ownership and acceptance behavior. Completed for this planning stage. |
| P1 — visual foundation and navigation | Draw the six flagship screens and their key states; define tokens/components; implement the shared navigation foundation and account entry. | A connected design/prototype demonstrates Home → Topics → Topic Detail → match → Results → Profile, including narrow screens and back behavior. Visual direction is reviewable before broad screen rollout. |
| P2 — real discovery | Home admin connection, Topics/collections/search, Topic Detail, persistent topic follows, mode availability. | An admin publishes a category/section change and a real player sees it; follows survive a new session; play launches the selected eligible topic/mode. |
| P3 — complete match loop | Queue/challenges, intro, question variants, acknowledgements, reveal, settlement, result, review/report, rematch and reconnect. | Two real local accounts complete and rematch; stale/duplicate input and disconnect cases preserve one correct outcome; a report reaches admin. |
| P4 — identity and competition | My/public profiles, friends, supported discovery, history, rankings, season/tournament flow, settings, notifications and chosen progression features. | All existing competition features remain reachable; profiles show actual data; tournament actions and settings work through their lifecycle. Optional progression passes its award/restart checks. |
| P5 — social extension, if included | Feed/posts/comments, directed follows if chosen, and message inbox/conversations. | Two accounts can publish/read/interact/message with real permissions, persistence, retry behavior and moderation. |
| P6 — release verification | Responsive/accessibility/platform checks and complete journey regression; targeted performance checks. | Agreed journeys pass at real viewport sizes, in browser and Telegram, with long EN/UZ content and failure states. No numerical scale promise without a measured benchmark. |

Build complete journeys in order. A visible Follow, Play, Rematch, Report or Chat action must have working behavior when it is introduced. Where a future capability is not ready, its availability contract controls presentation; a decorative button is not completion.

### Verification matrix

- Discovery: new user, no follows, no playable topics, deleted/renamed topic, unavailable artwork, admin section hidden/reordered and locale switch.
- Match: two accounts, practice, friend invitation, no opponent, simultaneous cancel/match, one answer per round, stale command, duplicate event, unanswered round, long question and media failure.
- Recovery: disconnect during question/reveal/results, refresh, background/resume, opponent departure, rematch expiration and server-reported settled result.
- Admin: change count/time/scoring/pacing or a category override; verify the next match uses it and the ongoing match retains its snapshot.
- Identity: self versus public profile isolation, real zero statistics, blocked/private player behavior, follows across sessions and historical detail after re-login.
- Competition: empty/unranked board, query changes during loading, pagination, full/closed tournament, byes, ready timeout, pause/cancel and final outcome.
- Interface: 320/390/768/1280 CSS-pixel widths, enlarged text, keyboard/focus, touch, reduced motion, safe areas, image/audio fallbacks, EN/UZ long labels and browser/Telegram Back.
- Social, if selected: duplicated publish/send, upload failure, reconnect ordering, unread reconciliation, blocked account behavior and moderation updates.

## 9. Implementation map

| Concern | Existing files/directories to use |
|---|---|
| Navigation/platform | client/src/App.tsx; client/src/shared/lib/telegram.ts; viewport and back hooks |
| Discovery | client/src/screens/HomeScreen.tsx; client/src/components/PlayMatchModal.tsx; categoryStore.ts; homeStore.ts |
| Match UI/state | client/src/screens/game/GameScreens.tsx; client/src/components/game/; client/src/overlays/GameOverlays.tsx; gameStore.ts |
| Review/report | ReviewAnswersModal.tsx; ExplanationModal.tsx; existing question administration plus new report contract |
| Profiles/friends | ProfileScreen.tsx; FriendsScreen.tsx; profileStore.ts; friendsStore.ts; server/src/main/profile.ts; server/src/main/friends.ts |
| Competition | LeaderboardScreen, SeasonScreen, TournamentsScreen, TournamentDetailScreen and their existing stores/domain APIs |
| Admin configuration | admin/src/pages/GameSettingsPage.tsx, HomeControlPage.tsx, CategoriesPage.tsx; admin/src/domains/gameSettings/contracts.ts |
| Server contracts | server/src/main/rpc-core.ts; home-page.ts; game-settings.ts; match-handlers.ts; match-helpers.ts; main.ts registrations |

Keep the local WSL setup and earlier fixes intact. This planning deliverable introduces documentation only in the repository. The extracted reference folder is outside application assets.
