# Profile customization and match sequence — September 14, 2026

**Deployment update:** This work is now live in the September 14 standalone release. See [production verification and recovery](VPS-DEPLOYMENT-2026-09-14.md); local-only statements below describe the earlier implementation checkpoint.

The user requested personal profiles beyond Telegram and the illustrated QuizUp match sequence. This change is local to the dedicated player 5201 / admin 3002 / Nakama 7360 stack. Preserve the existing question bank, unrelated progression/social/admin changes, and the other checkout's 5200/3001/7350 stack.

## Player behavior

- Profile → Edit profile opens a dedicated route, `#/profile/edit`. Players can save their display name, short bio, optional country, avatar and custom cover. Photo selection includes cropping, zoom and position controls, removal, bundled avatar presets and a Telegram-photo choice when available.
- Uploaded images are resized and re-encoded before saving. Canvas-added ICC metadata is stripped so browser-generated JPEGs satisfy the canonical server format. Avatar and cover changes share one atomic profile save. A stale editor cannot overwrite a newer revision, and a repeated save request is idempotent.
- Saved overrides survive Telegram authentication. An explicit removal stays removed. Public profiles, friends and match identities use the saved public identity. Media reads respect account availability and blocking.
- Earned titles, frames, covers and medals remain governed by progression ownership and visibility. An equipped earned cover takes precedence over the uploaded cover; editing an image does not grant or silently unequip rewards.
- Owner profiles use the requested ivory layout: large rounded cover, centered overlapping portrait, centered identity and actions, then earned achievements and XP. Public/searched profiles retain the classic full-image background, coral player-name header, white portrait/name/title, gold rank plaque and existing friend/follow/play/chat controls according to the relationship.
- Public profiles show up to three permitted featured medals around the portrait. Selecting a medal changes the gold achievement-name/date ribbon; opening the ribbon shows its read-only detail. Only earned showcase entries are used, with no invented rankings or awards. A saved custom cover or equipped earned cover fills the public background; the library image remains the default.
- Achievement galleries show featured medals and permitted recent awards without duplicates. Collection visibility and featured visibility remain separate existing preferences. Revoked access, logout and account changes remove the affected medals and open details; failed collection reads keep permitted featured awards and expose a retry.
- Match found uses a dark stage with an expanding outlined bolt, a horizontal seam and two player panels. Panels show actual profiles and permitted earned identity, with an explicit Bot label where applicable. No fabricated achievements or levels are displayed.
- Each round has a topic/round slate with the current scores, followed by the question alone. Choices arrive together after two reading seconds and animate into place. The existing full answer duration starts when choices become available. Reduced-motion preferences remove decorative motion.

## Backend and protocol

The existing Nakama authoritative match loop controls every stage. Countdown opcode 2 now carries server start/end timestamps. New opcode 23 carries the round ordinal, total, topic, scores and slate timestamps, without question content. Opcode20 first sends the question with empty options and `answersAvailable:false`; a second opcode 20 for the same ordinal releases options with `answersAvailable:true`. Packets include `questionShownAtMs` and `answersOpenAtMs`.

The server ignores answers before release. Bot response scheduling and answer timeouts start at release, and speed scoring excludes reading time. The minimum exposure check counts the reading period, allowing a legitimate quick selection after options appear. Reconnect snapshots describe the current stage and its remaining time; the client does not restart a local two-second delay. Repeated or stale packets do not reset an answer selection or replay question audio.

Admin Game settings → Flow now supports `questionReadMs` (default 2000) and `roundIntroMs` (default 1200), independently from countdown, reveal and answer time. Both accept whole milliseconds from 0 to 10000, with null restoring defaults. Values are frozen when a match starts. States created before the new protocol retain their existing instant-start behavior.

Profile RPCs:

| RPC | Purpose |
| --- | --- |
| `get_profile_editor` | Owner's current editable profile and revision |
| `update_profile` | Atomic account/override/media save with expected revision and request ID |
| `get_profile_media` | Resolve the current authorized avatar or cover reference |

Profile images use two bounded Nakama storage slots per account. Canonical JPEG limits are 256×256 / 32 KiB for avatars and 960×320 / 96 KiB for covers. Storage values cannot be written directly by clients. Replacements use versioned `profile-media:` references; old references stop resolving, and the authenticated media adapter caches a bounded set of Blob URLs. Logout/account switching clears that cache. No external image bucket or new SQL migration is required for this slice.

Deploy server, player and admin changes together. Match joins now advertise `questionSequenceVersion: 2`; only opted-in sessions receive the reading packet, while every client receives released choices. Older open tabs remain playable because their first QUESTION packet already contains options. Reconnects preserve this negotiation. Before a public rollout, run the normal release verification and a real Telegram/iOS/Android pilot; local Chromium checks do not establish device compatibility or production capacity.

## Verification

- Server timing and settings: 38 focused checks passed.
- Match presentation: 7 new browser regressions and 5 existing arena regressions passed, including media resolution, private progression, reconnects, early packets, responsive layouts and reduced motion.
- Live Nakama bot match: round slate → question with 0 options → 4 options observed 2001 ms later → reveal → next round. The existing configured 56000 ms answer window was preserved. Atomic name/preset/bio/country save and the resulting match identity passed against the running backend.
- Full server default suite: 399 passed, 30 optional checks skipped. Admin suite: 58 passed; admin build and lint passed.
- All 23 existing progression browser cases passed with the shared profile/navigation changes.
- A real full-app bot match confirmed the saved name, decoded preset avatar and country, no choices during reading, four enabled choices after exactly 2000 ms, the full existing 56-second timer, and no page errors.
- Real production-encoder JPEG roundtrip against local Nakama passed: atomic avatar/cover upload, reload, public identity and media retrieval by another account, idempotent save, rejected stale edit, removal and expiry of old image references.
- Client build/lint and all 119 unit tests passed. Final combined browser run: 30 sequence/progression cases passed; the 5 existing arena browser regressions passed separately.
- Real editor browser checks passed for file upload/cropping, name/bio/country/preset save, unsaved image drafts through Rewards navigation, a failed-save retry using the same request ID, reload, and English/Uzbek mobile layouts without page errors or document overflow. A second account decoded the saved avatar and cover on the public profile, saw the bio/country, and received no private statistics.
- The 17 new profile server cases are included in the default suite total. They cover atomic writes and CAS conflicts, exact replay, removal/provider resolution, access rules, image validation and editor-read failures. An unavailable editable snapshot now fails instead of presenting empty defaults.
- The backend was rebuilt and the isolated local Nakama container restarted; its health check passed. Production and real-device Telegram testing have not been performed for this change.
- After the final profile correction, client build/lint and all 119 unit tests passed again. The final combined browser run passed 48 cases: 7 match sequence, 5 arena, 23 progression/navigation, 8 achievement gallery, and 5 owner/public profile layout cases. Five additional public portrait/ribbon cases passed, including keyboard selection, read-only details, private collections, visibility revocation, mismatched viewer transitions, empty showcases and English/Uzbek layouts.
- Live checks against local Nakama confirmed the final owner/public layouts, decoded uploaded media and country, owner Edit navigation and the public More dialog, with no page errors or horizontal overflow at narrow mobile and desktop sizes.

Ignored local evidence: `logs/profile-match-*`, `logs/match-sequence-live.json`, `logs/profile-media-live.json`, `logs/profile-editor-app-live.json`, `logs/profile-editor-peer-live.json`, `logs/profile-hero-live.json`, `logs/profile-hero-browser-tests.log`. These logs do not belong in a public release; local authentication fixtures remain in ignored files.

## Final profile design direction

The centered ivory redesign applies to the owner's profile. The user explicitly rejected applying it to searched-player profiles and requested their original immersive background layout with QuizUp-style earned medals and named ribbons. That correction is implemented and verified. Preserve this distinction in future changes, together with the working editor, gallery visibility rules and match sequence above.
