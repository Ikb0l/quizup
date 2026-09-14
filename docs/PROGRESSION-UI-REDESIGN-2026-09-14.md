# Progression UI integration — September 14, 2026

**Deployment update:** This work is now live in the September 14 standalone release. See [production verification and recovery](VPS-DEPLOYMENT-2026-09-14.md); local-only statements below describe the earlier implementation checkpoint.

This records the latest correction pass after the user rejected the earlier card-heavy redesign and the progression navigation stack. It supersedes the first visual delivery from this date. The primary agent and two agents implemented and verified the changes locally.

## Delivered

- Progression is part of the app navigation. Journey, achievements, rewards and history replace the current progression history entry. One Back action returns to the actual originating profile or topic; direct links have a profile fallback. Receipt Back first returns to XP history. The real App feature-screen branch now renders the persistent Home / People / Play / Topics / Activity navigation.
- Owner profiles have a warm header and continuous profile surface, plain Edit profile / Play buttons, a compact XP rail, and Journey / Customize actions. Earned showcase and recent medals appear directly on the profile. New accounts show the first achievement, its authentic requirements and a play action, with an always-available collection link.
- Other players’ profiles show selected medals directly, or recent earned medals when their collection is permitted and no showcase is selected. Collection/detail access follows server visibility and block rules; cache invalidation, account changes and permission revocation remove stale details. Visibility copy accurately distinguishes mutual friends, public showcase and the full collection.
- Journey uses an open illustration and level/XP introduction, simple daily totals, next reward, unboxed achievement goals and ruled milestone rows. Topic progress is a flat list; empty progress has a useful action with no irrelevant sort/archive controls. Settings, privacy, celebrations and export are in a dialog opened by a compact settings action.
- Rewards use the actual identity across the page, typographic title rows, an open frame gallery, and large cover artwork with captions. The empty default cover no longer creates a placeholder rectangle. Locked try-on, discard, failed-save drafts, atomic equipment/showcase saving and explicit stale-save recovery remain intact. The sticky Save control is reachable above the main navigation.
- Achievements use an open medal collection with readable criteria, tier materials, earned/locked distinction, search and filters. XP history and receipt details retain their existing data and controls.
- English and Uzbek layouts, keyboard focus/dialog behavior, brief transitions and system/in-app reduced-motion support are retained. Decorative outgoing-arrow emoji were removed from the affected profile and progression actions.

## Existing XP and privacy rules

Eligible bot and practice sessions award overall and topic progress. The published initial rules apply a 0.75 multiplier to question/completion XP, with freshness and daily limits; bot wins do not qualify as competitive wins against people. The learning-day bonus is evaluated separately. Repeated questions within the freshness window do not generate fresh-question XP.

Mutual friends can see the selected profile showcase. The full collection separately follows private / friends / public preferences. Disabling public progression excludes players outside mutual friends; blocks override visibility. No backend accounting rules or question-bank records were changed by this UI pass.

## Artwork

The existing three original illustrated WebP covers and four editable SVG frames are reused. Generated cover files total **314,978 bytes**. The [artwork inventory and prompt set](../client/public/assets/progression/README.md) records provenance. Runtime references use local allowlisted asset paths with SVG fallbacks.

## Verification of this correction pass

- Client TypeScript/production build and ESLint passed. Existing large-chunk and Browserslist-data advisories remain informational.
- All **110 client unit tests** passed.
- All **23 progression browser scenarios** passed. They cover repeated navigation without history growth, origin/direct-link exits, global navigation, profile earned/zero states, public visibility revocation, atomic/stale saves, locked previews, artwork fallback, export, pending receipt recovery, keyboard dialogs and reduced motion.
- **32 additional responsive checks** covered journey, rewards, achievements and history in English/Uzbek at widths 320, 390, 768 and 1280px. No horizontal overflow, raw progression translation keys or page errors were found. Mobile and desktop screenshots were visually inspected.
- The profile agent also checked actual ProfileScreen rendering for earned/zero accounts, account switching, private collections, authentic requirements, Uzbek covered profiles and narrow/desktop layouts.
- A real browser login against local Nakama verified the fresh account profile, all four progression tabs, **12 internal tab changes without added history**, one Back to profile, persistent main navigation throughout, the Topics exit, settings dialog, and a loaded locked-cover preview. No browser page errors occurred. No unearned item was equipped or fake XP awarded.

Deterministic RPC fixtures verify owned rewards and earned achievements; the final real-backend check uses the existing local fresh account. Server accounting suites were not rerun because server behavior did not change. Production and real-device Telegram verification are outside this desktop-browser pass.

Evidence: ignored `logs/progression-integration-{build,lint,unit,browser}.log`, `logs/progression-integration-responsive.json`, `logs/progression-integration-live.json` and its reproducible local script. Inspected screenshots are under `/tmp/progression-integrated-*` and `/tmp/profile-integrated-*`.

## Local testing

- Player: http://localhost:5201/#/profile
- Admin: http://localhost:3002
- Nakama: http://localhost:7360
- Existing local test credentials: ignored `logs/progression-test-login.json`.

The other checkout on ports 5200/3001/7350 was preserved. No production deployment, Git commit/push or question-bank reset was performed.
