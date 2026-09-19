# Community photos and match presentation — September 19, 2026

Implemented and running locally on top of the existing reliability and community work. The shared VPS and GitHub were not changed. Preserve the unrelated uncommitted work in this checkout.

## Player experience

Community now uses a compact social feed with author/topic identity, optional captions and titles, photo galleries, heart/comment/save controls, additional reactions, and secondary settings in a menu. Long captions collapse in the feed. Existing comments, bookmarks, reports, moderation states, account-scoped drafts and one-Back navigation remain. English and Uzbek are supported.

Players can attach up to four photos, including photo-only posts. JPEG, PNG and WebP inputs are decoded, resized and re-encoded as JPEG; videos, SVG and animated formats are not accepted. Photos have editable descriptions, horizontal swipe galleries and an accessible keyboard lightbox. Landscape photos use their proportions within a bounded gallery frame instead of unnecessary square padding.

Match entrance now stages a white lightning medallion, expanding divider and opposing cover reveals. Results coordinate the medallion, heading, players, scores and actions. Existing uploaded profiles/covers remain. Reduced motion and reconnect behavior are preserved; effects do not delay the authoritative match state.

The server fixes question reading to **2,000 ms** in every mode. Stored pacing overrides cannot extend it. A visible countdown ring and “Answers in 2s/1s” precede the options; answering retains its full configured time. Admin shows the reading duration as fixed, while round introduction and other pacing controls remain editable.

## Photo storage and authorization

Migration **083** adds private, bounded PostgreSQL JPEG storage and immutable revision/image links. Photo bytes are fetched by authenticated RPC rather than embedded in feed responses or exposed through public URLs. Migration **084** normalizes the stored reading duration. The complete chain now has **83 files** (the earlier numbering gap remains).

- Input: at most 8 MiB and 20 megapixels; output: at most 1,280 pixels on either dimension and 192 KiB per JPEG. The server independently validates JPEG markers, dimensions, scans, byte bounds and excluded metadata before persistence.
- Upload retries use an actor-scoped request UUID and content hash. Posting cannot reference another account’s upload. Ownership checks, immutable revisions, image links, admission and post retry receipts commit atomically.
- Public reads require the currently published revision and recheck account status, topic policy and bilateral blocks. Pending replacement photos remain private while the earlier approved version stays visible. Removed posts and superseded photos lose public access.
- Separate capability-checked admin media reads allow moderation of attached current and historical photos. Admin details show proposed/published photos and revision history; reports retain the image references from the reported revision.
- Upload limits: 12/minute, 80/day for trusted users and 12/day otherwise; storage budgets: 500 images/account and 50,000 total. These are explicit bounded operating limits, not a claim of unlimited media capacity.
- Unattached uploads expire after 24 hours. The existing maintenance worker runs bounded cleanup; row locks and a fresh link recheck preserve photos attached concurrently. Linked revision evidence remains retained with the content/account lifecycle.
- Drafts contain image references, never base64. The player media cache is account-scoped, bounded to 32 images, refreshes after 60 seconds and revokes images on logout, blocks, hard invalidation and canonical removal. Failed loads have retry controls. A saved draft whose unattached photos expired asks the player to reattach them.
- Local/dev/beta HTTP request limits are raised to 512 KiB to carry one bounded base64 photo. Production already permits a larger HTTP body. No WebSocket upload limit was expanded.

## Activity and notifications navigation

The bottom Activity tab now opens the community feed at `#/activity`. Feed modes, posts, drafts, interests and settings live beneath that destination; existing `#/community/...` links remain supported and select Activity. Feed-mode switches replace their history entry. Direct links have a safe in-app fallback.

The top bell on Home and Community opens a dedicated `#/notifications` inbox. Unread counts remain on the bell, with an accessible localized count; the bottom Activity icon represents the feed and has no notification badge. The inbox retains filtering, read actions and event destinations. Returning from a post opened in the inbox returns to that inbox; returning from the inbox restores the originating page and community scroll position. Reloading an inbox URL retains its destination.

This navigation follow-up was implemented without agents. Five browser regressions cover tab ownership, badges/read actions, notification destinations, reload/back behavior, legacy links and 320px Uzbek layout. All 16 existing community browser tests also passed. The actual local app was checked through normal login for Home bell → inbox → Home, Activity → photo feed, and inbox reload → Activity.

## Discovery controls and result XP refinement

- Removed the large discovery introduction and repeated explanatory text. Topic artwork appears in a short horizontal row; people suggestions follow the first two posts. Empty Search shows a search prompt instead of the Discover feed.
- Replaced the toolbar refresh glyph with touch pull-to-refresh. It requires a downward release beyond the threshold while already at the top, cancels sideways/multi-touch/cancelled gestures, avoids photo/control interactions and suppresses concurrent refreshes. Errors retain posts with retry. A menu action and a keyboard-visible refresh button provide alternatives; reduced motion suppresses the spinner animation.
- Replaced the overflow dropdown and browser-native language dropdown with shared modal sheets. Focus stays inside, Escape/backdrop dismiss, and focus returns to the trigger. Language choices still send the existing server filter.
- Interests have searchable topic artwork rows, a ten-selection count, explicit sharing and a sticky save action. Settings collapse shared topic selection so notification toggles remain easy to reach. Hidden/muted content lists retain restore actions. Existing follows remain followed; editing public interests does not automatically publish other followed topics. Retry receipts and stale-revision review remain intact.
- Removed the redundant Community shortcut from Friends; remaining contextual community shortcuts use a vector chevron instead of the emoji-style arrow.
- Match results use a compact inline XP summary, actual receipt level progress, reward notice and detailed receipt access. Pending results do not invent XP; ineligible results show zero with an explanation. Back to topic is a full-width secondary action. The XP award rules, database and progression/profile layouts were not changed.

Verification for this follow-up: 28 community browser cases (16 existing flows, five navigation cases, seven gesture/discovery/settings cases) and three focused progression/results cases passed. Player build and lint passed. A real local login verified Friends, Discover, uploaded photos, both sheets and preferences; screenshots cover 320/390/650px layouts. Gesture tests use Chromium touch input; physical iOS/Android Telegram clients were not exercised. Results state coverage uses deterministic application fixtures, not fabricated database awards. Logs/screenshots are under ignored `logs/community-discovery-20260919/`. No deployment, data reset or production changes were performed.

## Verification

- `npm run check` passed. Server, player and admin production builds passed.
- Server default suite: 443 passed, 41 opt-in tests skipped. Player unit/store suite: 145 passed. Admin suite: 77 passed.
- Community isolated integration runner: fresh migrations/replay/check, 21 PostgreSQL tests and six real Nakama tests passed. Includes private pending photos, upload receipt retries, ownership rejection, immutable report images, moderation, bilateral blocks, removals and orphan cleanup.
- Match checks: 46 focused server tests, seven client sequence tests and ten browser cases passed, including reconnects, reduced motion and option timing. These overlap the default suite totals above.
- Community: 16 browser cases passed, including real browser JPEG preparation, retry after a lost upload response, photo-only posts, draft restoration, type/count validation, photo removal during an open lightbox and 320/390/1280px layouts.
- Actual local application: uploaded two existing WebP assets through the composer, reviewed their decoded photos in admin, approved the pending post and verified its player gallery. The local demonstration post is `51f36e3b-72d8-46cc-8d84-9a8ebe36a4fa`.
- Actual local bot duel: entered the two-player introduction, observed question and released-options packets with exactly a 2,000 ms server interval, submitted an answer and reached results. The QA participant surrendered to finish this short check; it does not claim a full live human-vs-human match was completed.

Screenshots/logs are under ignored `logs/community-photos-20260919/`; match reference captures are under `/tmp/match-motion-review/`. Real Telegram mobile devices, production upload traffic and a VPS rollout remain unverified. PostgreSQL storage has explicit limits; a larger media service/object-storage rollout is separate capacity work.

## Local operation

Player: `http://127.0.0.1:5301`; admin: `http://127.0.0.1:3102`; Nakama: `127.0.0.1:17450`; PostgreSQL: `127.0.0.1:55440/bk_community`. Migration 083/084 were applied after a database backup and only this Nakama process was restarted. Runtime configuration/process records are under ignored `logs/local-run-20260919/`; private login values remain there, outside version control.

The local database now also contains 1,169 existing sample questions across nine playable topics. This earlier local import did not replace production data or perform the deferred final question-bank review. Other local apps and PostgreSQL clusters were preserved.
