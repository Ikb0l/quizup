# Search lifecycle and map review

Local fixes and verification, 2026-09-30. No production deployment or GitHub push.
The screenshot establishes that the server refused solo play while a search was
active. Without that session's production logs, it cannot establish which race
occurred. The following paths were confirmed in code and covered by regressions.

## Confirmed failure paths and corrections

1. **Cancellation overtakes begin.** Previously, cancellation returned success
   when the HTTP begin had not created its owner record yet. That late begin could
   then claim the player before practice/bot startup. Both RPCs now atomically
   compare and update a cancellation ledger alongside ownership. A cancellation
   recorded first rejects that search's delayed begin, even after a solo start
   replaces `game_state`. The server's one-game ownership guard remains enforced.
2. **Reload loses the cancellation identity.** The client previously held it only
   in memory. It now retains its own search in account-scoped session storage;
   a reload can resume/replace or cancel it without adopting an unrelated tab's
   search. Failed cancellation retains the identity for retry.
3. **Replacement cancellation misses its predecessor.** Before the replacement
   commits, the previous search can still own the player. The client retains both
   identities until replacement is acknowledged and cancels both before allowing
   solo play. This survives lost acknowledgements and reloads. Unconfirmed RPC
   results cannot authorize the transition; account/intent changes invalidate
   stale cancellation results.
4. **Navigation and rapid input.** Returning home now cancels the search. Late
   cleanup cannot restore a match into another account or a newer intent.
   Practice claims its startup lock before awaiting category refresh/cancellation;
   repeated taps cannot create competing startups. A human allocation that wins
   the race is joined instead of creating a bot/practice match. Bot startup also
   reconnects if ticket cleanup retired the socket.
5. **Unstable search presentation.** Map camera drift and translating/scaling city
   pins made locations move independently of the portrait. The 60-second bot
   button also resized the footer and shifted the portrait. The map and portrait
   now share a stable stage; pins glow without translating, the radar remains
   animated, and the bot button's translated size is reserved before it appears.
   Map artwork is clipped to its stage so it cannot cover the status text.
6. **Technical errors as user copy.** The recovery page translates known search
   conflicts, strips runtime stack frames from other messages, and provides a
   guarded retry. Search controls show preparation progress and block competing
   bot/cancel taps while the handoff is running.

## Verification

- Server build passed; full suite: **623 passed, 56 opt-in checks skipped**.
- Client production build and lint passed; full Node suite: **253 passed**.
- Four browser tests passed. Coverage includes English/Uzbek, 320×568,
  360×650, 667×375 and 1280×800 viewports, visible actions, error recovery,
  normal/reduced motion, and measured marker stability through animation phases
  and the bot-button reveal (less than one CSS pixel of displacement).
- Real Nakama 3.21.1 on disposable PostgreSQL 16 passed the cancellation-before-
  begin/solo-start regression, normal matchmaking, atomic storage, audit replay,
  and tournament reconnect/surrender with durable question exposure.
- Logs and mobile screenshots: `logs/search-lifecycle-review/`.

## Release constraints and practical limits

Deploy the matching server and client together, server first, using the existing
release procedure. The delayed-begin protection requires the new server; updating
only the frontend is insufficient. These changes require no additional SQL
migration; this workspace's preceding question-bank changes still require 105.

Cancellation receipts last ten minutes, are pruned on access, and are capped at
512 per account in one storage record. Reaching the cap fails explicitly rather
than evicting an unexpired receipt and falsely confirming cancellation. This is
a bounded late-request window, not an indefinite tombstone. Client predecessor
tracking is also bounded and refuses further replacement until cleanup if full.

Session storage can be unavailable or lost when a webview is destroyed. An
unknown search in another session is not silently cancelled; the existing lease
expires after 75 seconds without renewal. The error explains this ownership
conflict. Browser emulation and native server checks passed; a physical Telegram
WebView/network-interruption test and production canary remain release checks.
No new concurrent-user capacity measurement was made for this change.
