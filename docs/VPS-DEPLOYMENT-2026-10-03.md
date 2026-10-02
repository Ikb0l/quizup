# QuizUp deployment — 3 October 2026

Release `bk-20261003-profile-awards` is live at https://app.quizupuz.chat.
Nakama 3.21.1 reports application version `1.0.0+eafde0008f9c0f71`.

The client includes the reviewed SVG awards and reveals, tournament effects and
their lifecycle fixes, personal profile redesign, decorative-chevron cleanup,
and cover editor improvements. New covers use portrait framing with previews of
the actual profile on phone and desktop. Fixed-height overlays preserve text
contrast on bright covers. The backend accepts 720×1080, 600×900 and 480×720 JPEG
covers within the existing 96 KiB limit, alongside legacy 960×320 covers.
Previously cropped banners need the original photo reuploaded for new framing.

Only the client and Nakama containers were replaced. The admin build remains
`bk-admin:20260930-import-matchmaking`. All 39 other running containers retained
their IDs and start times. Existing environment, runtime settings and shared
proxy configuration were preserved. No database migration was needed; all 109
recorded migration checksums passed. No question imports or account resets were
performed. The deployed source, regression tests and release notes are also
synchronized to the GitHub repository's `production` branch.

## Verification

- Client and server built from a frozen source copy using existing production
  settings; the frontend credential check passed.
- All 33 profile/image tests passed against that release build. Earlier local
  verification includes 30 browser tests plus project checks and builds.
- A 133,032,732-byte production backup was restored into an isolated database.
  The exact new runtime passed schema readiness and authenticated save, reload
  and media retrieval for all four cover sizes. The test account existed only
  in the clone; no real Telegram credentials were supplied to that runtime.
- Staged and public browser checks passed at widths 320, 390 and 1280, including
  login/registration views, deep links, resource loading and 26 sound effects.
  No JavaScript errors, CSP violations or horizontal overflow were detected.
- All 188 public client files and the loaded runtime bundle matched their
  release hashes. The previous client's 38 superseded hashed assets remain
  available for already-open clients. Entry HTML is not cached.
- Player, admin and API proxy routes report the expected healthy runtime.
  Startup had no error/fatal entries. All 481 users, 56,466 questions (43,120
  active) and the existing tournament were preserved.
- Admissions are open; active matches, pending accepted results, pending
  progression and unbalanced XP counts were zero. Eight historical ownership
  references had no recent activity and were left intact.

## Release and recovery

- Release: `/home/quizup/releases/bk-20261003-profile-awards`.
- Restricted backup: `/home/quizup/deploy-backups/bk-20261003-profile-awards`.
- Deployment evidence: `logs/deploy-20261003-profile-awards/`.
- Active overlay: the release's `compose.release.yml`, combined with
  `/opt/quizup/beneficial-knowledge/docker/docker-compose.prod.yml`, production
  `.env.production.ready`, and the existing September 23 `.env.runtime`.

The release also contains `compose.frontend-rollback.yml`, which restores
`bk-client:20261002-image-tap` while retaining the new compatible backend. Use it
with the same Compose project (`docker`) and environment files, targeting only
`client` with `up -d --no-deps --no-build --pull never`. After new clients have
loaded, backend recovery must retain portrait-cover support. A database restore
is a separate recovery operation, not an application rollback.

Temporary admission maintenance covered only QuizUp's localhost ports during
the switch. The maintenance rules, candidate container and isolated database
were removed afterward. Physical-phone testing was not part of this deployment.
