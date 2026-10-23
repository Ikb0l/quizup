# App audit fixes — October 23, 2026

Implementation of the 28 confirmed findings from the October 23 audit, deployed in clean release `bk-20261023-clean` with existing application data preserved. See the [deployment receipt](DEPLOYMENT-2026-10-24.json). This work fixes existing behavior; the suggested self-paced learning and missed-question practice features remain separate enhancements.

## Changes by audit finding

| Finding | Implemented behavior |
| --- | --- |
| 01 Authentication | Bridge handoffs require a short-lived host signature. Authentication strips client-supplied internal markers. Admin authorization requires SQL provenance written after verified authentication, plus existing role and ban checks. Native custom linking/unlinking and client storage mutations are denied. Distinct host accounts can share a display name. |
| 02 Block privacy | Private profile/history reads check canonical blocks in both directions before reading private information, independently of native friendship cleanup. |
| 03 Answer timing | Released options update the client with the server's authoritative answer window. |
| 04 Rematches | Leaving or starting a different match clears rematch state. |
| 05 Saved challenges | Pending answer recovery is scoped per challenge, preserves the first choice across reloads, and reconciles terminal status. |
| 06 Resume | Transient join failures retain recovery and expose Retry. Finished runtimes check durable results before discarding recovery. |
| 07 Cancelled archives | Archive outcome classification matches the live cancellation policy. |
| 08 Score disclosure | Reconnect snapshots hide the current question's score gains until reveal. |
| 09 AFK accounting | Raw AFK evidence is retained while season rating, progression capture and match archives recognize its settlement policy. Pending historical facts still require ordinary rating receipts. |
| 10–12 Home publishing | Atomic base-revision checks protect concurrent changes. Editing is disabled during publication. Failed readback retains the submitted draft and operation identity instead of adopting cached data. |
| 13 AI rejection Cancel | Cancelling the rejection prompt performs no mutation. |
| 14 AI generation recovery | Durable rejection receipts distinguish rejected input from uncertain delivery. Rejected input can be corrected; uncertain attempts retain immutable retry identity. |
| 15 Settings reset | Reset restores the loaded snapshot even when the discarded draft is invalid. |
| 16 MMR correction recovery | Definitive rejection is durably recorded and releases the editor. Retried committed operations replay their receipts before checking mutable bounds. |
| 17 Zero ratings | Player sign-in/session mapping and Admin list/detail/category reads preserve explicit zero ratings. |
| 18 Cancel friend request | Only pending invitations are cancelled. Concurrent accepted friendships and native edge counts are preserved. |
| 19 Relationship refresh races | Account, mutation and read generations prevent old request/blocked-list responses from restoring stale rows. |
| 20 Public identity | Invitations and blocked lists resolve profile overrides consistently, including explicit avatar removal. |
| 21 Report recovery | Definitive invalid/rate-limit rejection releases editing; uncertain delivery retains its original retry details. |
| 22 Chat accessibility | A polite live region announces only newly received remote messages, without replaying history or moving composer focus. |
| 23 Document language | Initial Uzbek markup and subsequent language changes set the document language correctly. |
| 24 Contrast | Topic heading sizing, saved-filter hints and rank labels meet the tested contrast requirements. |
| 25 Admin startup | Ordinary web login does not request Telegram's SDK. Mini App loading is asynchronous and bounded, with sign-in fallback. |
| 26 Profile races | Refresh generations, account epochs and profile revisions prevent stale responses from replacing newly saved identity. |
| 27 Home visibility | Hidden configurable sections remain absent; normal navigation still provides access to Play. |
| 28 Tournament notices | Finalization remains recoverable until every completion notice is durably inserted. Retrying does not duplicate rewards or inbox notices. |

## Database and runtime rollout

Four new migrations are required. Earlier migration files are unchanged:

- `173_home_publication_revision.sql`: Home revisions/publication receipts and durable AI rejection outcomes.
- `174_afk_outcome_accounting.sql`: AFK progression/season accounting and receipt guards.
- `175_verified_auth_identities.sql`: server-owned authentication provenance.
- `176_friend_request_cancellation.sql`: conditional invitation cancellation with native relationship/count compatibility.

The clean deployment applied these migrations before starting the new runtime, then published the player/Admin clients. The deployment receipt records the live verification. Old Home composers are deliberately rejected until refreshed because they lack a base revision.

Existing Admin sessions must sign in again to establish verified provenance. No legacy profile metadata is backfilled into authorization proof. Existing role restrictions and live revocation checks still apply. The app already writes application data through validated RPCs; native storage write/delete and custom account link/unlink endpoints are now blocked.

Migration 174 fixes new and pending AFK accounting. It does not rewrite already-applied or sealed historical season ledgers. Any historical correction must use the existing review/rebuild workflow. Previously finalized tournaments missing notifications are not mass-notified retrospectively.

## Trusted host bridge contract

Unsigned bridge links no longer authenticate. A trusted host must set the same private `BRIDGE_AUTH_SECRET` on its backend and in Nakama's runtime environment; it must contain at least 32 characters. Dev/WSL and production Compose configurations pass this optional value through. An empty value disables bridge authentication while normal sign-in remains available. Never expose this secret through a `VITE_` variable or browser code.

The host signs JSON claims with these fields:

```js
const issuedAt = Math.floor(Date.now() / 1000);
const claims = {
  version: 1,
  userId: 'quizzy_' + hostUserId,
  displayName: verifiedDisplayName,
  issuedAt,
  expiresAt: issuedAt + 120,
};
claims.signature = createHmac('sha256', process.env.BRIDGE_AUTH_SECRET)
  .update('bk-bridge-v1\n' + JSON.stringify([
    claims.userId, claims.displayName, claims.issuedAt, claims.expiresAt,
  ]))
  .digest('hex');
```

`createHmac` comes from Node's `node:crypto`. The canonical ID must match `^quizzy_[A-Za-z0-9_-]{1,121}$`; the signed display name is a string of at most 100 characters. Times are integer Unix seconds. The maximum lifetime is five minutes, with 30 seconds of future issuance tolerance. Sign only an account authenticated by the host.

Send `bridgeUserId` (the canonical ID, or its suffix) and `bridgeToken=JSON.stringify(claims)` as URL query parameters encoded with `URLSearchParams`. The player removes these parameters before submitting the handoff. The credential is a bearer token until expiry: keep it out of analytics, logs and shared URLs. Display-name query parameters are not trusted by the server. Invalid handoffs fall back to ordinary sign-in.

## Verification

Full project checks and all three production builds passed with `BUILD_REVISION=audit-fixes-20261023`. Final suites: **402 client tests, 316 Admin tests, and 847 server tests passed**; the general server run skipped 105 environment-gated tests. Separate enabled PostgreSQL and pinned Nakama 3.21.1 checks passed for affected behavior, including all 9 native auth/Home checks. These separate runs do not imply every environment-gated suite was executed. Evidence is recorded in [verification.json](../logs/app-audit-fixes-20261023/verification.json).

- All 175 application migration files through migration 176 were applied to a fresh UTF8 PostgreSQL database after Nakama's core schema. The final migration chain and its checksums were verified after the cancellation race fix; all 171 earlier migration files match the pre-edit snapshot.
- Actual Nakama checks cover unsigned/forged bridge rejection, signed bridge login, duplicate display names, native link/unlink and storage guards, legitimate Admin/Telegram login, and Home publication/replay/stale revision rejection.
- 56 gameplay/navigation/browser checks passed, including recovery, saved challenges, mobile layouts, results, Play and dialogs. Separate auth, Home/language, chat and Admin startup checks passed.
- The 28-state mobile accessibility scan found no remaining confirmed contrast or overflow defects and no page errors. Two pre-existing automated scroll-focus flags were manually checked as keyboard reachable in Chromium. Physical screen-reader/Telegram-device acceptance was not performed.
- SQL checks include AFK accounting/idempotency, Home publication and AI outcome races, private chat/reports, season/championship RPC contracts, question selection and settings. Invitation cancellation passed 8 checks including both race directions and 40 concurrent races; restoring the former lock order in a temporary negative control reproduced the deadlock.

Final evidence is saved in `logs/app-audit-fixes-20261023/`; additional working logs remain under `/tmp/bk-fixes-20261023/`, with social/game SQL logs linked in the verification receipt. The read-only audit baseline remains at `/tmp/bk-audit-20261023/`; the exact pre-edit source snapshot is `/tmp/bk-fixes-20261023/before/`. These temporary evidence files are local, not deployment artifacts.

The permanent native auth regression is `server/tests/reliability/auth-runtime.test.js`. It is gated by `AUTH_RUNTIME_TEST_URL` (loopback only) and explicit synthetic `AUTH_RUNTIME_SERVER_KEY`, `AUTH_RUNTIME_BRIDGE_SECRET`, `AUTH_RUNTIME_ADMIN_TOKEN`, `AUTH_RUNTIME_ADMIN_ID` and `AUTH_RUNTIME_BOT_TOKEN`. Run it only against a disposable migrated database: it creates synthetic users and publishes an unchanged Home snapshot to exercise real receipts.

## Account-opening follow-up — October 24 (Asia/Tashkent)

The reported startup error was reproduced with a valid Telegram account containing emoji and non-Latin text. The installed Nakama SDK decoded JWT claims as ordinary Base64/Latin-1, corrupting some base64url/UTF-8 payloads before profile loading. A shared decoder now covers native sign-in, saved sessions, and refresh in both frontends while preserving the original signed tokens. Frontend release `bk-20261024-auth` is deployed; the game server and database were unchanged by this follow-up.

Validation: 429 player tests, 316 Admin tests, both production builds, original-image failure reproduction, real signed Telegram authentication and expired-session refresh in the isolated clone, and public sign-in/restoration with live Unicode tokens. Physical Telegram WebViews were not tested. [Evidence](DEPLOYMENT-2026-10-24.json).
