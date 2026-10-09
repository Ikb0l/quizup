# QuizUp deployment — 6 October 2026

Initial release `bk-20261006-match-feedback` was followed by the
[saved-challenge latency and animation hotfixes](VPS-CHALLENGE-HOTFIXES-2026-10-06.md).
The current runtime is `1.0.0+ae5124da09768737`, and the current Compose overlay is
`/home/quizup/releases/bk-20261007-challenge-start/compose.release.yml` after the
7 October startup-transition fix recorded in the same hotfix document.
The original rollout below remains its historical verification record:

- Player: https://app.quizupuz.chat
- Admin: https://admin.quizupuz.chat
- Nakama 3.21.1, application `1.0.0+0eb8a466181b1313`.

Public access reopened at **05:07:09 Asia/Tashkent** (00:07:09 UTC). The controlled
switch took **53.3 seconds**. Admissions are open and all three application
containers are healthy.

The release includes the reviewed match effects, separate score packets, streak
celebrations, leader/winner fire, sounds, and configurable admin preview. It also
includes the pending saved-challenge independence and identity-artwork catalogue
changes in the verified workspace. The score-display and admin-preview audio
cancellation fixes from the final review are included.

## Migration and data verification

The existing production release had migrations through 116. Applied:

- `117_saved_challenges_independent_play.sql`
- `118_progression_identity_collection.sql`
- `119_match_feedback.sql`

All **118 recorded migration checksums** passed verification. The existing
production environment and runtime settings were preserved. No feedback settings
were saved in production during verification; the new controls were exercised as
unsaved drafts. Actual policy saves, mode overrides, duplicate receipts, stale
revision rejection, and audit records were tested against the restored clone.

All **482 users**, **56,466 questions** (**43,120 active**) and the existing
tournament were preserved. Question and image-content digests matched across the
switch. Pending accepted results, pending progression, active/saved matches and
unbalanced XP accounts were zero. Thirteen historical ownership references had no
recent activity and were left intact.

## Release verification

- Built client, admin and runtime from a frozen source copy with the existing
  production frontend settings. Source/artifact manifests matched; scanning found
  no private credentials embedded in frontend output.
- The exact release build passed 26 focused server tests; one environment-gated
  test was skipped. Broader local review checks, builds, 41 admin tests, 30 browser
  cases, server tests and PostgreSQL coverage are recorded in
  [the feature verification record](plans/match/FEEDBACK-AND-ADMIN.md).
- A **134,094,199-byte** preflight backup was restored into an isolated PostgreSQL
  database with the production locale. All three migrations and the exact new
  runtime passed readiness there. A separate **134,094,310-byte** backup was taken
  immediately before switching.
- Clone-only admin saves passed read/save/refetch, sparse mode overrides,
  exactly-once audit, duplicate receipt and stale revision checks. A real practice
  match honored the saved profile: a 120ms base reveal reserved approximately
  1299ms/1298ms for the first two correct answers and 3399ms for the third streak
  with its configured 2500ms hold. Every score component matched its award.
- Two clone-only saved-friend attempts passed frozen-question integrity,
  invitation/completion deduplication, score privacy, exact score components,
  request retries and unchanged rating. No real Telegram credentials were supplied
  to the rehearsal runtime.
- Staged and public player browser checks passed at 320, 390 and 1280 pixels;
  admin checks passed at 320, 390 and 1440. Login, deep links, shared fire assets,
  packet toggles, reduced motion and inheritance worked. All 26 player audio
  assets decoded within their duration budget. No JavaScript errors, failed app
  responses, player CSP violations or horizontal overflow were observed.
- All **349 public frontend files** and the loaded runtime bundle matched their
  release hashes. The images retain **612 player** and **511 admin** older hashed
  assets for already-open clients. Entry HTML remains uncached.
- Player, admin and API proxy routes report the expected healthy runtime and
  schema. The startup log contained no error/fatal entries.
- Only the player, admin and Nakama containers were replaced. All **38 other
  running containers** retained their IDs/start times and expected health.

The initial rehearsal harness used an incorrect synthetic authentication body;
it was corrected to match the SDK and the complete rehearsal passed afterward.
The candidate player's inherited localhost health probe was also aligned with
production's existing IPv4 probe. Neither adjustment changed application code or
production configuration.

## Recovery and evidence

- Release: `/home/quizup/releases/bk-20261006-match-feedback`.
- Restricted backups: `/home/quizup/deploy-backups/bk-20261006-match-feedback`.
- Local evidence: `logs/deploy-20261006-match-feedback/`.
- Previous release: `/home/quizup/releases/bk-20261005-saved-challenges`.

The active overlay is the new release's `compose.release.yml`, combined with the
existing `/opt/quizup/beneficial-knowledge/docker/docker-compose.prod.yml`,
production `.env.production.ready`, and September 23 `.env.runtime`, using Compose
project `docker`. Existing images and runtime bundles were retained. The operator
script restores the previous application overlay if verification fails while
access is still gated; it never restores production data automatically.

After admissions have reopened, recovery should retain migrations 117–119 and a
compatible runtime. A database restore is a separate recovery operation and must
not be used as an ordinary application rollback.

Temporary candidate containers, the restored database, local verification tunnels
and scoped maintenance rules were removed. Shared proxy configuration and other
applications were unchanged. No physical-phone or concurrency-capacity test was
performed in this deployment, and no GitHub push was performed.
