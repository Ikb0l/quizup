# Admin publishing workspace

The admin library separates private work from publication. Topic and tournament editors use server revisions to reject stale saves. The implementation is local; deploying it is a separate operation.

## Authoring and collections

- Questions autosave as private, owner-scoped drafts. The browser keeps a recovery copy when a save cannot complete. **Publish** validates the full question and commits it against the published base revision. Conflict comparison requires explicit choices. Revision history can be restored into a new draft.
- The preview embeds the player's actual question components at `/admin-preview`. It renders supplied content anonymously, including images, reading passages and the two-second answer delay. Set `VITE_PLAYER_URL` when player and admin use different origins. The player nginx configuration permits framing only on that anonymous entry.
- Imports accept JSON, quoted CSV, XLSX (first worksheet), or a ZIP containing one data file and JPEG/PNG/WebP images. Map image filenames and descriptions explicitly. Answer indexes can start at zero or one, or use exact answer text. True/False options must retain their canonical answer mapping.
- Limits: 5,000 records, 20 MB input, 50 MB expanded ZIP, 1,500 archive entries, 500 topic definitions in a backup manifest. Processing happens in a worker; normalized rows/errors and checkpoints persist in PostgreSQL. A paused upload resumes after selecting the identical source file.
- Publishing an import is atomic. Invalid rows block publication unless the admin explicitly selects valid rows only. Identical questions are skipped. Retrying a committed operation does not publish duplicates. Cancellation and publication serialize on the import record.
- Backup manifests can create missing topics, including hierarchy and archived state, in the same transaction as the questions. Existing topic settings are retained. This requires both import and category-management permissions.
- Exports support current filters, selected rows and a full backup including inactive content. An immutable, owner-scoped export snapshot expires after one day; paging cannot mix later edits into the file. Exports contain portable image bytes and topic definitions. Large collections must be split into packages within the import limits. Invalid legacy records are listed in the export error report.
- Bulk archive/restore checks every selected revision and commits all changes together. Permanent deletion remains restricted to the existing privileged action.

## Topics and tournaments

Topic workspaces expose identity, artwork URL, hierarchy, question-bank minimum, question-count inheritance, optional answer-time overrides and affected content/events. Active children and upcoming dependent tournaments prevent unsafe archiving. Topics inherit the global answer time until an admin explicitly enables an override. The configured answer time and minimum bank are enforced in match selection. Hierarchy cycle protection remains in PostgreSQL.

Tournament setup separates details, local-time schedule, competition rules, questions, bots/rewards and review. The custom pool picker supports up to 500 questions without silent truncation. Preflight rejects missing/archived/out-of-topic questions and incomplete topic pools. Automatic banks are bounded at 5,000 questions; underfilled topics are excluded and shown in the review.

At start, the database validates content again and freezes question records, image references and resolved bot settings in the same transaction as the bracket. Match initialization reads that snapshot even if live questions or topics are subsequently edited/archived. Existing events that started before this migration retain their legacy behavior. Pause/resume does not recapture content. Paused edits are limited to the name, description and spectator setting. Other lifecycle changes use their existing dedicated actions and permissions.

## Verification and operations

Migrations **086–091** are additive and must run before starting the new runtime; startup verifies their checksums. Do not edit these migrations after deployment.

Release sequence:

1. Back up the target database and retain the previous runtime/admin/player artifacts.
2. Rehearse migration against a restored copy. Check existing content and account counts.
3. During a controlled restart window, apply migrations with `node server/scripts/migrate.cjs`, verify with `--check`, then start the matching runtime and serve the admin/player builds together.
4. Verify authoring, import review/publication, export download, tournament preflight and a test match. Watch RPC errors, failed draft saves and tournament start errors.

Prefer a forward fix after new writes or tournament starts. Restoring an old database backup discards intervening writes; reverting only the runtime may bypass frozen-content behavior. Do not remove the new tables as a routine rollback.

Images referenced by any question revision, draft, import or tournament snapshot are retained. For orphan maintenance, set `DATABASE_URL` or explicit `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` and credentials as appropriate, then run:

```sh
node server/scripts/prune-question-assets.cjs          # dry run, at most 100 candidates
node server/scripts/prune-question-assets.cjs --apply  # remove only unreferenced assets unused for 7 days
```

Core checks:

```sh
npm run check
npm run build
npm --prefix admin test
npm --prefix server test
```

Database regressions use a **dedicated disposable database** whose name includes `admin_verify` or `admin_test`. Apply Nakama and application migrations first, then set `ADMIN_WORKSPACE_DATABASE_URL` and run `server/tests/admin/{publishing-workspace,tournament-content,export-and-assets}-sql.test.js`. They verify concurrent publication, ownership, rollback, cancellation, backup hierarchy, stale edits, frozen tournament content, stable exports and protected image history. They never target the live database by default.

## Local acceptance — September 20, 2026

All three applications build, and repository type/lint checks pass. Admin tests: 85 passed. Server tests: 453 passed, 45 opt-in environment tests skipped. Ten dedicated PostgreSQL checks and 20 browser/local acceptance checks passed. The latter cover draft/publication/history, topic editing, JSON/CSV/XLSX/image ZIP imports, cancellation, portable-image round trips, stable exports, tournament creation/editing, mobile overflow, preserved pagination and existing player login.

A restored copy of the local database passed the upgrade before applying it to the working database. Hashes confirm that the existing 1,171 questions and 13 topics were preserved. The local migration ledger verifies 90 files. Deployment to the VPS and GitHub publication are separate remaining operations.

`npm audit` reports 22 advisories in other admin dependencies (12 high, 8 moderate, 2 low); neither new import dependency has an advisory. A broader dependency upgrade was outside this change. The production nginx/container deployment and production load testing were not run locally.
