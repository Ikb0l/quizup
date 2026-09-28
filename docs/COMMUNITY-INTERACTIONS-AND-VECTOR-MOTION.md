# Community interactions and app motion — 28 September 2026

Implemented locally. No VPS deployment or GitHub push was performed. Existing gameplay, rating, matchmaking and topic-picker work is preserved.

## Community fixes

- Reactions update the affected post/comment immediately, including cached detail views, pinned posts and reply anchors. They no longer invalidate every community view. The server returns current viewer-filtered reaction counts/bookmark state in the write response, including receipt replays. This is an additive response field, with a client fallback for older servers and no new database migration.
- Failed reactions roll back their own fields while retaining other successful changes. Slow feed refreshes and pagination cannot overwrite a newer mutation. Saved lists revalidate after confirmed membership changes, including opening Saved before the save response arrives.
- Busy reaction buttons retain keyboard focus and keep their colors; repeated submissions are guarded synchronously. Unchanged post rows retain their component state.
- Post and comment options are in their author headers. The accessible action sheet contains editing, deletion, hiding, muting and reporting. Delete confirmation stays inside the viewport, previews the affected content and initially focuses Cancel. Pending deletion cannot dismiss the dialog. A stale revision requires reviewing current content; an uncertain response retries the original receipt.
- Photo renewal retains the decoded image until its replacement is ready. Removing one photo revokes only that image; account/block resets still revoke all protected media. Marking notifications read and initially loading follow summaries no longer refresh the entire community feed.
- Comment composers now start at one 46px line, grow with text up to 160px (less in short viewports), and shrink after clearing/sending. The character count and actions share a compact footer; the comments heading and spacing are smaller. Replies and edits share the same sizing, including restored drafts and width changes. Labels, 16px input text, 44px action targets, multiline Enter and existing save/retry behavior remain available.

## App-wide SVG feedback

Custom vectors reuse the app's existing colors and geometry:

- Heart, helpful, celebrate and bookmark feedback, with brief local motion on the actual selection.
- Topic selection checks draw in; navigation icons settle into their selected state.
- A notification bell gives one short cue when its unread count increases.
- Page-turn loading vectors on startup, shared loading screens and progress receipt waiting states.
- A connection cue during matchmaking; tournament registration checks and relevant invitation/victory toast vectors.
- XP fills grow using transforms and a short SVG glint. Match receipts animate from their actual previous XP fraction, without delaying or changing the accessible total.

There are no new image downloads, dependencies, vibration or sound calls. Reduced-motion and page visibility are shared subscriptions. Only waiting states loop; those loops stop off-screen, on hidden tabs or when motion is disabled. No layout/scoring/timing changes were made to active questions.

## Topic artwork loading

- The previous hook cached promises but returned no image on each new mount, even after a successful read. It also waited for IntersectionObserver and then applied native lazy loading again. Community covers displayed initials until a separate onLoad event.
- A shared cache now exposes decoded covers synchronously on remount, deduplicates concurrent reads and decodes new covers before presentation. Community and discovery use the same readiness state. Configured covers use a stable neutral surface during a genuine first load; unrelated illustrations/initials only appear when no artwork is configured or loading fails.
- Public, immutable uploaded JPEGs persist in browser CacheStorage, bounded to 64 covers (each server payload is limited to approximately 128 KiB). Storage denial/quota failures leave the memory cache functional. Invalid persisted bytes are replaced through the normal authenticated RPC. Private community photos never enter this cache.
- A maximum of four reads/decode operations run concurrently. Decorative covers and the bounded six-topic metadata warmup use at most two slots; visible cards can promote queued work. Topic heroes, the active top-five row, selected match setup and match entry get priority. Off-screen catalogue covers retain proximity loading.
- New artwork IDs automatically get new cache entries. Old completions cannot overwrite a new topic. Cover dimensions remain fixed, and there is no extra fade, shimmer, timer loop or image dependency.
- A first-ever cover still requires a network read; an initial reload also requires local storage access and decode. The app remains interactive during that work. Browsers may evict persistent storage; that recovers through a normal read.

## Verification results

Detailed command logs and screenshots are in `logs/community-motion-20260928/`.

- Client production build and ESLint.
- 244 client unit tests, including seven new artwork cache tests; 598 server tests passed (55 opt-in cases skipped in the default server suite).
- Fresh local UTF-8 PostgreSQL/Nakama integration: 21 SQL/media checks and 7 live runtime checks, including current reaction counts, receipt replay and comment/bookmark targets. The test runner now creates its disposable database explicitly as UTF-8, because the local PostgreSQL cluster defaults to SQL_ASCII. No existing database was changed.
- Browser coverage includes community operations/navigation, 320px deletion, rollback, stale writes, photo renewal/removal, vector lifecycle, both reduced-motion preferences, navigation, topic selection, progression, startup, matchmaking, game effects/results and mobile layouts.
- After the artwork change, six new browser checks passed for delayed loads/geometry, immediate cached remounts, offline cached reloads, replacement IDs and stale responses, off-screen loading, storage denial and corrupt bytes. Another 46 browser cases passed across community discovery, topic selection/actions and progression. Production build and ESLint passed. Screenshots at 320px and 390px were checked for overflow and stable artwork.
- Early browser runs exposed fixture setup issues (locale, scroll container and a lazy gallery outside the viewport). Those fixtures were corrected and the affected tests passed on subsequent runs; both original and follow-up logs are retained.
- Compact-comment follow-up: production build, ESLint and nine targeted community browser cases passed, including two new tests for growth/capping/reset, draft restoration, responsive reflow and failed edit recovery. Desktop and 320px Uzbek screenshots were reviewed; the empty input measured 46px and the narrow page had no horizontal overflow. Follow-up artifacts are in `logs/compact-comments-20260928/`.
- A short Chromium development-fixture sample at 390×844 and 4× CPU slowdown recorded 149 frames, p95 16.7ms, maximum 50ms and no >50ms long tasks during four reaction toggles over a 20-post feed. This is a scoped desktop-browser measurement, not a physical-phone FPS guarantee.

Local previews (synthetic fixture data, no real account writes):

- `http://localhost:5200/tests/community-harness.html?photos#/activity`
- `http://localhost:5200/tests/vector-motion-harness.html`
- `http://localhost:5200/tests/topic-artwork-harness.html`

The existing Vite server on port 5200 remains running. Disposable verification databases and Nakama processes are removed by the integration runner.
