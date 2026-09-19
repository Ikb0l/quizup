# Topic communities — September 19, 2026

Follow-up: [community photos and match presentation](COMMUNITY-PHOTOS-MATCH-MOTION-2026-09-19.md) adds optional photo posts, a redesigned feed, migrations 083–084 and updated verification. The text-only scope and 81-migration count below describe the earlier delivery.

Implemented locally on top of the existing September 19 reliability work. This is an application feature delivery, **not a production deployment or a claim that the entire product is ready for unrestricted launch**. The VPS, GitHub, production accounts, and question bank were not changed. Preserve the other uncommitted reliability changes in this checkout.

## Delivered experience

- People, topic pages, and owner/public profiles link into Community without adding a sixth main-navigation item or replacing the approved profile/cover layouts.
- Following, Discover, Saved, My posts, profile/topic feeds, text search, language filters, and deterministic cursor pagination. Following combines followed topics, followed players, and the current player's posts.
- Plain-text posts with optional titles; persistent account/topic drafts; edits with explicit stale-version recovery; comments and one level of replies; deleted-parent placeholders; Like/Helpful/Celebrate reactions; bookmarks, hiding, author/topic muting, and restoration settings.
- Private-by-default public-interest sharing, up to ten onboarding interests, additive topic follows, and topic/player suggestions explained by actual activity, completed play, related topics, or explicitly shared interests. Private interests, progression, and match histories are not exposed to other players.
- Topic headers and one-Back navigation are preserved. A valid discussion-only topic can render from community metadata while Play/Practice explain that a quiz is not available. English/Uzbek copy, keyboard controls, focus/error states, and 320px player layouts are covered.
- Admin queue/search/filters, immutable revisions, reports and evidence, approval/rejection/removal/restoration, pinning and locking, global/topic policies, expiring restrictions, trust overrides, and audit records. A maximum of three published posts can be pinned per topic.

## Authority and consistency

`community_read`, `community_write`, `admin_community_read`, and `admin_community_write` use bounded contracts. Player writes atomically commit permission checks, rate admission, immutable text revisions, moderation state, notification intent, and the request receipt. Reusing a request ID with another payload fails. Editing and administrative changes require the observed revision; failed saves do not discard the player's draft.

New players enter review until their account is at least 24 hours old and has three normally completed archived matches. Completed practice counts; rating and XP do not grant trust. Administrators can explicitly override trust with an audited reason. Community restrictions do not ban gameplay or create friendships. Posting/reactions produce no XP or rating changes.

Default limits are 4,000 body characters, 120 title characters, and 1,000 comment characters. Posts allow 3/10 minutes and 20/day for trusted players, 2/day for untrusted players. Comments allow 3/minute and 100/day or 10/day respectively. Reactions allow 60/minute. Community reports share the existing ten-report daily ceiling, and all unique player mutations also have a 180/minute admission limit. Committed identical retries do not consume these counters again.

An edit awaiting review leaves the previous approved text visible. Owners can find their pending/rejected/removed posts in My posts. Reports preserve the exact published revision reported and remain connected to the existing moderation queue. Blocks apply in both directions to direct IDs, feeds/search, saved posts, discovery, comments/counts, and notification reads. Relationship locks serialize a block with an interaction. Archived topics retain their discussions and stop accepting contributions; topic UUIDs remain stable through renaming.

Hiding filters ordinary/topic feeds. Saved and profile views are explicit destinations and may still show a hidden post. Muting removes authors/topics from aggregate discovery/following and suppresses associated community inbox events. A block or removal overrides saved status and every ordinary read. Sharing interests requires explicit opt-in.

## Notifications and recovery

Comments, replies, and moderation decisions create durable, deduplicated inbox intent. There are no mass new-post notifications or reaction notifications. Delivery rechecks current visibility and per-kind preferences. Notification bodies contain generic wording rather than user content.

`_cron_community_dispatch` runs from the existing maintenance worker; writes also attempt a small delivery batch. PostgreSQL inbox insertion is idempotent. Nakama code 140 sends a transient `{type:'community',inbox:true}` invalidation; the client fetches authoritative content/counts. Signal leases recover after a crash, and duplicate invalidations cannot create duplicate inbox rows. A socket outage cannot change a successful post into a failed save. No Telegram push was added.

## Data and rollout

New migrations **075–082** contain the community tables, versioned read/write functions, moderation, and delivery recovery. There are now **81 migration files** in the full application chain; the existing numbering gap is intentional. Use the checksum migration runner and matching generated runtime manifest. Never replay old migrations manually on a populated production database.

Global `enabled` and `write_enabled` default to false. A super admin can enable the feature in Community → Policy after the matching migrations/runtime/player/admin assets are deployed. Ordinary moderators have `community.view` and `community.moderate`; policy changes require `community.configure`, restrictions/trust require `community.restrict`.

For a future release: back up the correct application database, deploy the complete tested local reliability/community release with the existing migration job, verify schema startup and maintenance dispatch, then enable the feature for a small pilot. To stop submissions, turn off writing; to hide the feature, disable it. These controls retain content, evidence, and audit history. Do not reset the production database or alter unrelated VPS applications.

## Verification and practical limits

- Fresh PostgreSQL 16 database: all 81 application migrations applied; rerun/check applied zero and verified all 81.
- Real SQL integration: 15 tests passed, including simultaneous create retries and posting limits, pending/public revisions, immutable reports, tombstones/replies, cursor binding, pin-cap races, block/write serialization, restrictions/trust, archived topics, notification deduplication, and expired signal-lease recovery.
- Real Nakama 3.21.1 integration: 5 tests passed with independent player/moderator/super-admin sessions, Unicode/custom public identities, permission denials, reports, inbox counts, saved topic follows, disabled accounts, service-only cron, and a live websocket invalidation.
- Player: production build/lint, 144 unit tests, and 13 automated browser flows passed. Additional full-app live browser checks verified trusted publishing, pending-account privacy, comments/reactions/bookmarks, topic headers/back-scroll restoration, and 320px layout without page errors.
- Admin: production build/lint, all **77 tests**, and real browser moderation/policy/report/restriction workflows passed. Live tests dropped a response after a pin committed, retried the same request successfully, tested stale-revision recovery and ordinary-moderator denials, and checked four 390px views.
- Repository `npm run check` passed. The default server suite passed **439 tests**, with **40 opt-in checks skipped**. Community SQL/runtime checks were also run explicitly as described above; these counts overlap the default suite's gated entries and must not be added into a unique-test total.
- CI now includes `server/scripts/community-integration.cjs`: it creates a uniquely named local database, migrates/replays/checks it, runs real SQL and Nakama/websocket tests, and deletes only its own database/runtime. The exact runner passed locally with PostgreSQL 16; the configured CI service is PostgreSQL 15 and has not run on GitHub in this session.
- Verification logs are under ignored `logs/community-20260919/`; fixture sessions and browser screenshots are under `/tmp/bk-community-20260919/`. These are local QA artifacts, not deployment records or production credentials.

Real Telegram iOS/Android devices, a populated production-database rehearsal, production traffic/load, and delivery after an actual VPS rollout remain unverified. Earlier unrelated gated workflows and content/editorial limitations in [the reliability report](PRODUCTION-FIX-REPORT-2026-09-19.md) remain separate work.

Reproduce the complete community integration with `DATABASE_URL` pointing to a disposable local PostgreSQL service, `LIVE_NAKAMA_BINARY` pointing to the pinned binary, and `node server/scripts/community-integration.cjs` after building the server. SQL-only checks use `COMMUNITY_TEST_DATABASE_URL` and `node --test server/tests/community/community-sql.test.js`. The Nakama suite additionally takes `COMMUNITY_LIVE_URL` and `COMMUNITY_LIVE_KEY`; boot the same built runtime against that database first. Browser fixtures use `PLAYWRIGHT_MODULE` and `CLIENT_TEST_URL` with `client/tests/community.browser.cjs`.

Local QA services for this session: player `127.0.0.1:5301`, admin `127.0.0.1:3102`, Nakama `127.0.0.1:17450`, PostgreSQL `127.0.0.1:55440`. Player port 5201 is the separate browser-fixture Vite process. Inspect processes before reusing ports; these services may not survive a machine/session restart.
