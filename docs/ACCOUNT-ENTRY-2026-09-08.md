# Account entry and startup — September 8, 2026

Implemented and verified locally, working alone. No VPS changes.

## Behavior and presentation

- Login, registration, startup, connection recovery and Telegram signed-out screens now share the white/ink/coral presentation and Plus Jakarta Sans typography. Short forms, persistent EN/UZ language selection, inline field errors, accessible labels/autocomplete and mobile scrolling replace the older inline-styled page.
- Authentication submissions keep the form mounted. Failed login and registration preserve entered values and the intended hash destination. A synchronous submission guard prevents repeated events from sending duplicate requests.
- Referral validation belongs to the exact normalized code checked. Edits, mode changes and unmount invalidate earlier requests. Server validation remains authoritative at registration; the existing referral and password rules are unchanged.
- The real local expiry test found that JavaScript date parsing accepted an expired database timestamp during “Check.” The server now returns an expiry boolean computed by PostgreSQL, matching the atomic reservation's database-clock boundary. No migration is needed for this fix.
- Session startup runs once across StrictMode effect replay. Transient profile/refresh/network errors preserve stored credentials and show Retry; malformed, expired-without-refresh and explicitly rejected credentials return through login. HTTP rejection status is preserved when converting RPC errors. Cached profile identity is cleared until restoration succeeds.
- Saved reduced-motion/high-contrast settings and viewport handling apply before authentication as well as inside the app. OS reduced motion also suppresses entry/loading animation.
- Telegram controls appear only for configured methods. The widget loader shares an in-flight script, times out after ten seconds and removes failed scripts so Retry can work. Local/provider cancellation and late callbacks are guarded. Signed-out Telegram sessions offer explicit sign-in or Close instead of an endless loader. Server signature verification is retained.

## Verification

- Client build passed; all **47 client unit/store tests passed**. Eight new session tests cover web/Telegram transient failures, retry, rejection and malformed credentials; three helper tests cover Telegram loading and safe error copy.
- Three permanent browser regressions passed: duplicate login submissions/input preservation, referral response races/mode changes, and registration field errors/duplicate-name preservation. The first two failed against the original implementation. Run against the local stack with `npm --prefix client run test:auth-browser`; it needs `playwright/test` installed or `PLAYWRIGHT_MODULE` pointing to an available installation, with optional `CHROMIUM_PATH`.
- Server build passed; full server tests: **279 passed, 18 skipped** (includes optional SQL suites). Referral SQL suite: **5 passed** against an isolated local PostgreSQL schema, subsequently removed.
- Real API/browser journey passed invalid login, missing/expired referral checks, duplicate nickname, registration, exactly one referral use, intended topic navigation, reload with connected socket, offline startup and Retry, real token refresh, expired session and login to the original destination. The owned account and referral fixtures were removed in finally.
- Both forms passed EN/UZ at 320/390/768/1280px, no horizontal overflow and zero axe WCAG A/AA violations in the checked screen. Short 320×480 scrolling, OS/app reduced motion and hidden unconfigured Telegram controls passed. Entry animation is allowed to settle before screenshot/contrast checks. Screenshots were visually reviewed.
- A separate temporary local preview exercised configured Telegram controls using a stub widget: script failure/retry, provider cancel, local cancel/late callback, and a forged payload rejected by the real backend. The real Telegram SDK launch parser produced one initial request under StrictMode; invalid initData, Retry and signed-out/re-entry behavior passed. That preview was stopped afterwards. A genuine signed Telegram account journey was **not** tested because the normal local bot configuration is empty; no claim of production Telegram verification is made.

## Evidence and limits

Ignored evidence: `logs/auth-entry-before.log`, `logs/auth-entry-final.log`, `logs/auth-session-{before,after}.log`, `logs/auth-client-tests.log`, `logs/auth-server-tests.log`, `logs/auth-referral-sql-{before,after}.log`, `logs/auth-expired-referral-before.log`, `logs/auth-live-20260908.log`, `logs/auth-layout-live.log`, `logs/auth-telegram-live.log`, `logs/auth-final-build.log` and `logs/auth-{login,register}-{en,uz}-{width}.png`.

The real account journey log records successful account/session stages and an initial contrast check made during entry animation. Its layout section was rerun separately with settled animation and passed. The temporary Telegram preview initially served stale source because its WSL file watcher was not polling; restarting it with polling verified the current signed-out screen. These harness issues are not open product failures.

Password recovery, interest onboarding, maintenance/version negotiation and newly defined authentication methods are not implemented by this slice. They need their own existing/product contracts. Next local work is durable historical question review and reporting.
