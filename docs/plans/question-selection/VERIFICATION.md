# Question selection: implementation and local verification

Recorded 2026-09-30. Implementation is local. No VPS deployment, GitHub push,
question deletion or XP reset was performed.

## Implemented

- New matches freeze a versioned selection policy. The default considers roughly
  ten games of question history per player and topic, with a 50-question floor
  and 1,000-question cap. Both players' histories participate equally. If fresh
  content is sufficient, the default selects it before reusing recent content;
  otherwise it prefers the least recently exposed eligible content. Difficulty
  and family constraints can relax, and diagnostics explain the result.
- Selection reaches the full valid active bank through lightweight metadata,
  then fetches only the selected question bodies. Match admission releases the
  catalogue so full banks are not retained in each authoritative game. Publication
  revision checks prevent mixing content across a concurrent bank change.
- Duplicate playable content is excluded even when IDs differ. Content identity
  includes the passage, image identity/alternative text, choices and correct
  answer, while preserving meaningful capitalization. Family keys provide soft
  variety within a match. Regulation and overtime reserves share the uniqueness
  check. Both opponents receive the same frozen choice layout.
- Delivered questions enter durable per-player history independently of rating
  settlement. Unused overtime reserves do not become confirmed exposure. Pending
  reservations cover interrupted games; completion merges by exposure time and
  does not overwrite a newer reservation. Legacy history remains available for
  rollback. Nakama's copying of newly assigned state maps is covered by a unit
  regression and the real reconnect/surrender test.
- Authoring, drafts, imports and exports support `familyKey`, `learningObjective`
  and `optionOrder` (`shuffle` or `fixed`). Database guards reject new active
  semantic duplicates. Existing rows are retained; invalid content and extra
  identical copies do not increase playable capacity.
- Staged replacement imports stay inactive until reviewed activation. Activation
  changes all affected topics in one transaction and retains the previous bank.
  Restore rejects intervening content changes. Revision checks and mutation
  receipts protect stale reviews and lost-response retries.
- Admin question pages show usable counts, difficulty supply, regulation/overtime
  capacity, recent selection diagnostics and settings. Accuracy uses current
  content revisions, displays insufficient data below 20 exposures and separates
  unanswered exposures from answer-time averages.

## Verification

Evidence is retained in `logs/question-selection-verification/`.

| Check | Result |
| --- | --- |
| Client, server and admin builds | Passed |
| Root `npm run check` | Server type check and both frontend linters passed |
| Full server regression suite | 616 passed, 56 opt-in checks skipped, 0 failed |
| Admin suite | 117 passed across 26 files |
| New focused selection tests | 18 passed, included in the server total |
| PostgreSQL publication tests | 7 passed, including staging, activation, stale revisions and restoration |
| Real Nakama 3.21.1 smoke | Passed: queues, atomic storage, audit replay, tournament reconnect/surrender, both-player exposure, unused reserves and analytics |
| Seeded selection simulation | 1,000 matches, 15 questions each, 2,000-question bank, 150 recent questions per player: zero repeats inside that history window; 1,999 distinct questions used |

The simulation's correct-answer positions were 3,772 / 3,677 / 3,771 / 3,780
across 15,000 selections. This is evidence against obvious positional bias, not
a proof about every question bank. The CPU microbenchmark excludes database and
network costs: fair selection from 2,000 candidates had p95 0.893 ms; from 10,000
candidates, p95 4.400 ms in Node. These are not Nakama admission latency estimates.

## Concurrency measurement

Local Linux/WSL, PostgreSQL 16, native Nakama 3.21.1, one 2,000-question synthetic
bank, three regulation questions plus overtime reserve, four client generators,
1,000 users and 500 target matches. The answer hold allows simultaneous games to
be observed before completing them. Progression capture/application was disabled
by the disposable capacity fixture; this does not measure XP throughput.

The controlled comparison used `GOMEMLIMIT=2GiB` and a 3,000 MiB RSS guard for both
selectors. The legacy selector reached 439 fully joined games before the guard
stopped it at 3,034 MiB. The updated selector reached all 500 games, held them
together for over 20 seconds, completed all 500, and reported zero errors,
disconnects or heartbeat timeouts. Its initial successful run peaked at 2,068 MiB
RSS. The final bundle repeated the pass at 2,062 MiB peak RSS, held all 500 games
for 32 seconds and had queue p95 2.106 seconds. All 1,000 players had exactly three
confirmed history entries with no leftover reservation; every completed game had
three delivered-content keys and zero recent reuse. All sockets drained after
teardown. Reports are `load-final.json` and `load-history-proof.json`.

Earlier runs with a 4 GiB Go memory limit reached the 3,000 MiB RSS guard before
completion. Those failures are retained. The final implementation explicitly
releases admission catalogues, and the controlled comparison gives both engines
the same GC budget. This establishes the tested 500-game scenario only; it does
not establish 2,500 or 5,000 concurrent-game capacity or a production memory limit.

## Release and rollback

1. Use the existing application backup and coordinated release procedure. Apply
   migrations through `105_question_selection_review_fixes.sql` with the migration
   runner before starting the matching new server/admin builds. Migration 104 is
   unchanged; 105 contains the review corrections. Their checksums are in the
   generated schema manifest. Do not hand-run only part of a migration.
2. Review **Questions → Question bank readiness and selection**. Migration enables
   version 2 only when a selection config does not already exist. Existing matches
   retain their frozen content and policy. Existing question rows are not deleted.
3. Keep the default fresh-first policy initially. Monitor recent-history reuse,
   degraded-history counts, difficulty shortages, match admission and completion.
   Content facts still need editorial review: structural validation cannot verify
   whether a question's stated answer is correct.
4. To prepare the later replacement bank, import with **Stage as a replacement
   bank**, review counts/content, then activate the collection. The restore action
   is available while the replacement and archived bank remain unchanged.
5. For selector rollback, choose **Legacy selection (rollback)** in the admin
   settings. This affects new matches and preserves the compatible migration and
   recovery code. Rolling back the server binary alone is not a schema rollback.

The latest-selection dashboard reads at most 1,000 events; durable diagnostic and
receipt tables currently have no automatic purge. Set an operational retention
policy before long-running high-volume use, without deleting idempotency receipts
needed by recoverable completions. Family spacing is within a selected game;
families are not a separate cross-game exclusion window. Overtime capacity and
freshness remain limited by the actual valid bank size.

## Review corrections verified 2026-09-30

All five findings from the follow-up review are fixed locally:

1. Both live and snapshot export queries select the family, learning objective
   and fixed/shuffled answer-order fields that the response already exposes.
2. Staged activation checks every staged question against its original import
   topic while holding the publication lock. Moving a question to another topic
   blocks activation and displays a warning in the admin review. Move it back or
   create a new reviewed import to proceed.
3. Tournament admission retains both players' recent history when splitting its
   reserved pool into regulation and overtime, keeping fresh regulation questions
   ahead of previously seen reserves when enough fresh questions remain.
4. Switching from legacy selection back to version 2 merges legacy updates even
   when a version 2 history already exists. A saved legacy projection prevents
   unchanged history from being marked recent on every read. Legacy storage has
   no exposure timestamps, so changed legacy entries are conservatively treated
   as recent; newer reservations and known content identities are preserved.
5. Database normalization uses the same whitespace set as JavaScript regardless
   of database locale. Migration 105 repairs existing eligibility and content
   keys without deleting questions, including historical copies that become
   equivalent after normalization.

Verification of the corrected bundle:

| Check | Result |
| --- | --- |
| Server build, admin build and admin lint | Passed |
| Focused server regression tests | 39 passed, included in the full server total |
| Full server regression suite | 619 passed, 56 opt-in checks skipped, 0 failed |
| PostgreSQL publication/identity suite | 11 passed, including actual export SQL, moved staged topics, all 25 JavaScript whitespace characters and existing-row repair |
| Focused admin selection tests | 5 passed, including disabled activation for changed topics |
| Migration runner on disposable PostgreSQL 16 | Applied 105; schema check passed; repeat run applied zero migrations |
| Real Nakama 3.21.1 smoke | Passed: matchmaking, atomic storage, Unicode audit replay, tournament reconnect/surrender and durable exposure |

Server and runtime test logs are in `logs/question-selection-review-fixes/`.
The 500-match capacity measurement above predates these five corrections and was
not repeated for this scoped repair. No VPS deployment or GitHub push was made.
