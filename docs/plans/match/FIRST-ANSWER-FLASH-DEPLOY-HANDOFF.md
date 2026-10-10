# First answer flash deployment handoff

The fix is implemented and tested locally. The remaining task for Luna is to deploy the player client and synchronize the fix to GitHub. Keep this a small release; the investigation is complete.

## Current state

Workspace: `/mnt/c/users/ikbolj0n/desktop/beneficial-knowlede/beneficial-knowledge`.

The first answer reveal briefly mounted the branded “Loading reveal…” screen. Each phase had a separate `React.lazy` wrapper despite sharing one module. The fix loads one `GameScreen` component and switches phases inside the loaded module. Practice and ranked matches share this path.

Exactly four implementation and test files changed:

- `client/src/App.tsx`
- `client/src/screens/game/GameScreens.tsx`
- `client/tests/match-sequence-harness.tsx`
- `client/tests/match-routing.browser.cjs` — new

The new regression failed before the fix and passed afterward. Completed checks: client lint, production build, all 370 client unit tests, four full-app routing browser cases, and 47 existing gameplay browser cases. Evidence is in `logs/first-answer-flash-20261010/verification.json` and adjacent logs. Do not repeat the full suites unless source changes or a new failure warrants it. The local `client/dist` was built for verification; rebuild with production settings for deployment.

Nothing from this fix had been pushed or deployed at handoff time; see Completed deployment below. The temporary Vite server has been stopped. This workspace has no `.git` directory. An existing clean clone is `/tmp/bk-github-20261010`, last checked at `13a3d79` on the private repository `Ikb0l/beneficial-knowledge`, branch `production`.

## Client release procedure

1. Read `docs/VPS-DEPLOYMENT-2026-10-10.md`. Connect using `ssh quizup-vps` and inspect the running client image, Compose labels, and health. Last known release: `/home/quizup/releases/bk-20261010-season-operations`; runtime `1.0.0+b709956c3a6c0f05`. If production has advanced, preserve its newer configuration and reconcile the small patch with the newer client source.

2. Create an isolated release directory, for example `bk-20261010-first-answer-flash`. Build the updated client using the current production public Vite settings. The existing build pattern is in `logs/deploy-20261010-season-operations/prepare-local.py`; reuse its client build and credential checks only, not its whole deployment workflow. Read private environment files into restricted files or process memory, never terminal output. Settings come from `/opt/quizup/beneficial-knowledge/.env.production.ready` and `/home/quizup/releases/bk-20260923-01/.env.runtime`. Preserve same-origin proxy settings, public Nakama key and `/` base path. Do not package local development environment files.

3. Package only `client/dist` into a uniquely tagged image based on the currently running client image. Overlay the new files without deleting old hashed assets, so existing tabs can still load their chunks. Preserve the current nginx configuration. Ensure public files are readable (`chmod -R a+rX /usr/share/nginx/html`). Keep source and artifact hashes with the release.

4. Run the candidate image on a free localhost port. Check actual HTML and its entry JS/CSS return 200, assets match the build, `/health` succeeds, and HTML retains its no-cache policy. Record the current client image for rollback before switching.

5. Write a new Compose overlay that changes only `services.client.image`. Use the existing production overlay, then append the new client overlay. The command shape is:

```bash
docker compose -p docker \
  --env-file /opt/quizup/beneficial-knowledge/.env.production.ready \
  --env-file /home/quizup/releases/bk-20260923-01/.env.runtime \
  -f /opt/quizup/beneficial-knowledge/docker/docker-compose.prod.yml \
  -f /home/quizup/releases/bk-20261010-season-operations/compose.release.yml \
  -f /home/quizup/releases/bk-20261010-first-answer-flash/compose.client.yml \
  up -d --no-deps --no-build --pull never client
```

Use the inspected current overlay if it differs. This release requires no migrations, database copying, maintenance gate, backend build, or restart of Nakama, workers, Admin, PostgreSQL, Redis or the shared proxy. Do not run the generic full-stack deployment scripts.

6. Verify `https://app.quizupuz.chat` serves the new HTML and referenced assets, and the client is healthy. Confirm unaffected container IDs/start times are unchanged. Check a first-answer transition in practice with an existing permitted test session if available; do not claim a live match was tested unless it was. The existing automated regression already covers correct/wrong first answers in practice and ranked UI. If the deployed client fails verification, restore only the captured previous client image using the same scoped command. Do not invoke an older whole-release rollback.

## GitHub and completion

Fetch the existing clone and reconcile any upstream changes. Copy only the four changed files above and this handoff from the workspace. Commit and push normally to `production`; never force-push, copy private environments, or include logs, dependencies or build output. If the clone is gone, clone the same repository afresh. GitHub push alone does not deploy the VPS.

Record the new client release/image, source commit, public checks, and client-only rollback command in the deployment notes. Remove only the temporary candidate container. Finish with a concise report distinguishing deployment, GitHub synchronization, and any unperformed live-browser check.

## Completed deployment

Deployed 2026-10-10 17:53:55 +05 as a client-only release, after candidate verification on `127.0.0.1:18080`.

- Image `bk-client:20261010-first-answer-flash` (`sha256:29daed4601718b467ffaae064b6e92238c45f92740db520d9b9c3c32ef254ed0`), built from the running `bk-client:20261010-season-operations` image with only `client/dist` overlaid; previous hashed chunks remain available to open tabs.
- Client container `b2cf4444338d91f55a75736f9932d00336d396ba6cae969622f58a837d730cec` is healthy. `https://app.quizupuz.chat` serves the new HTML (`sha256:4073e7a64118da85a495de30fdf570766139b2782f9f4aca529bc16201dec977`), `/health` is 200, entry assets are 200 and hash-matched, and HTML keeps its no-cache policy. The other nine production containers kept their IDs and start times; the switch took 12.1 s.
- Candidate checks also confirmed the Nakama `/v2/` proxy and `/ws` route, and that previous `App`/`GameScreens` chunks still serve 200.
- Rollback restores the previous image with the scoped client command in `/home/quizup/releases/bk-20261010-first-answer-flash/deploy-notes.md`.
- Not performed: a live first-answer click-through in a real session. The browser regression file runs outside the tests CI executes; the client lint, unit and build jobs cover this change.
