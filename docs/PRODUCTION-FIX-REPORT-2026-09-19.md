# Functional repair report — 2026-09-19

Implementation and verification are complete for the enabled code repairs described here. **The application is not yet an unrestricted production-ready release.** Six unfinished workflows are explicitly unavailable, educational content still needs editorial review, and populated production data/deployment/provider behavior has not been verified.

## Counts and scope

- **26/26 local findings implemented and checked.**
- **75 external functional groups reviewed: 68 fixed in the scoped paths, 6 gated/unavailable, 1 editorial item open.** Gating is not completion of the feature.
- These registers overlap. They are not 101 unique bugs and their counts must not be added.
- Work follows the requested functionality/data-consistency scope. Two high-reasoning agents assisted; no provider messages, production migrations, deployment or content reseed were performed.
- Base checkout: `e561dcb`; changes are local and uncommitted. Original source/reproduction reports describe the pre-fix checkout, not the current behavior.

Inputs: [local audit](PRODUCTION-LOGIC-AUDIT-2026-09-19.md), [external reconciliation](AUDIT-RECONCILIATION-2026-09-19.md), and both Markdown reports supplied in `C:\Users\IKBOLJ0N\Downloads\audit`.

## What changed

An accepted match now persists its completion facts before ratings, statistics, history, progression and tournament effects. Both players’ rating updates use one versioned storage batch with immutable receipts. Failures leave durable work to retry; final results remain recoverable after the match process disappears. Provisional results can be replaced without repeating sounds, awards or navigation changes.

Tournament start/recovery owns a specific runtime and game ordinal. Series results and participant totals commit together; waitlists and promotions serialize; pause preserves usable readiness time; cancellation reaches running matches. Reward claims distinguish pending work from completed grants.

Publishing, account provisioning, notification delivery, reporting, imports, AI execution and manual donation confirmation gained explicit transaction/receipt boundaries. Database startup is tied to the release migration manifest. Admin publishing and MMR adjustments retain durable actor/before/after records in the repaired paths.

## Verification

Final command results are recorded per suite; overlapping checks are not added into a unique-test total.

| Check | Result | Practical limit |
| --- | --- | --- |
| Server build and full suite with real SQL/runtime opt-ins | 460 passed, 0 failed; 29 separately gated checks skipped | PostgreSQL 16 locally; CI uses PostgreSQL 15 |
| Client production build, lint and unit/control-flow suite | Build/lint passed; 132 tests passed | Does not simulate real mobile networks |
| Admin production build, lint and suite | Build/lint passed; 60 tests passed | Local browser DOM environment |
| Selected Chromium flows | 18 passed | Login/registration, startup, layout and match sequence use controlled API fixtures |
| Fresh migration and replay | 73 applied; repeat applied 0; check verified 73 | Disposable UTF-8 database, not a copy of production data |
| Exact CI integration command | 38 passed, 0 failed, 0 skipped | Included in/overlapping the broader server checks |
| Additional existing SQL suites | 86 passed, 0 failed; 1 gated test already covered by the full run | Existing Docker discovery redirected to a disposable local UTF-8 PostgreSQL database; assertions unchanged |
| All four Compose configurations | Validated | Configuration validation is not deployment/load testing |
| Seed content audit | 1,119 checked; 0 structural errors; 1,484 warnings | Does not establish factual answer correctness |

Actual Nakama **3.21.1** executed compatible single/all/multi-topic tickets, runtime reconnect, a still-live stale tournament row, surrender settlement, and paired storage rollback on a version conflict. Its admin wrapper also executed a Unicode SQL update/replay: exactly one mutation receipt and one audit row persisted. This checks runtime behavior beyond mocks.

The initial browser auth failures came from an unmocked anonymous device-session request in an otherwise stubbed test. The fixture now supplies that session; all three auth browser cases pass. An initial optional SQL run used a SQL_ASCII fixture database and rejected multi-codepoint emoji; the rerun uses the UTF-8 disposable database used by the runtime checks. Neither workaround changes application behavior.

## Local register

| ID | Original issue | Resolution |
| --- | --- | --- |
| LOCAL-F01 | Maintenance resets a still-running tournament after 45 seconds | Fixed — Runtime-aware, owner-fenced tournament recovery. |
| LOCAL-F02 | Human surrendering while ahead against a bot receives the tournament win | Fixed — Explicit winner slot survives human/bot reporting. |
| LOCAL-F03 | Partial tournament result loses participant accounting permanently | Fixed — Atomic ordinal and participant accounting. |
| LOCAL-F04 | History failure prevents final results after ratings have changed | Fixed — Durable completion; result delivery survives projection failure. |
| LOCAL-F05 | Simultaneous matches overwrite earned MMR | Fixed — Latest-value paired CAS rating settlement. |
| LOCAL-F06 | One player's failed rating update is never recovered | Fixed — Atomic paired rating batch and replay receipts. |
| LOCAL-F07 | Small question banks become permanently unplayable after use | Fixed — Fill from eligible previously seen real questions. |
| LOCAL-F08 | Full events reject players before waitlist insertion | Fixed — Atomic enrollment-or-waitlist path. |
| LOCAL-F09 | Abandoned-match status blocks a tournament round indefinitely | Fixed — Terminal outcomes are accepted consistently by advancement. |
| LOCAL-F10 | Reward claim succeeds while failed payout can never retry | Fixed — Pending/granted receipts and retryable payout. |
| LOCAL-F11 | Pausing consumes players' readiness time | Fixed — Pause timestamps restore remaining readiness time. |
| LOCAL-F12 | Paused structural edits invalidate existing brackets | Fixed — Bracket structural settings are immutable after creation, including pause. |
| LOCAL-F13 | Accepted 61–200 second timers silently become 60 seconds | Fixed — Accepted tournament timers reach runtime unchanged. |
| LOCAL-F14 | Accepted question counts above 200 are truncated by the cache | Fixed — Cache and loading support the configured count through 1,000. |
| LOCAL-F15 | Reconcile accepts a batch size its service rejects after job claim | Fixed — Reconcile request limit matches its service limit. |
| LOCAL-F16 | Manual Reconnect does not reconnect and disables further attempts | Fixed — Reconnect establishes a socket and real membership. |
| LOCAL-F17 | Reload loses recovery after one minute of play; bot fallback has none | Fixed — Resume record survives long games; bot fallback persists it. |
| LOCAL-F18 | Normal web/restored sessions queue with 1000 MMR instead of current rating | Fixed — Server reads canonical current global rating for queue admission. |
| LOCAL-F19 | Late bot-creation response overrides successful Cancel | Fixed — Generation/owner checks ignore late fallback responses. |
| LOCAL-F20 | Account switches retain and repopulate the wrong friends state | Fixed — Account-scoped friends reset and stale response guards. |
| LOCAL-F21 | Admin accounts reuse another account's saved-view cache | Fixed — Admin account transition clears query cache and retry identities. |
| LOCAL-F22 | Retrying a partially failed Home publish duplicates banners | Fixed — One idempotent SQL Home publish operation. |
| LOCAL-F23 | Notification campaign permanently skips a recipient after a transient failure | Fixed — Durable per-recipient/channel campaign retries. |
| LOCAL-F24 | Legacy migration replay fails on valid retained sticker messages | Fixed — Migration ledger/checksums prevent old destructive replay. |
| LOCAL-F25 | Stars ignores otherwise valid environment-only bot configuration | Fixed — Shared environment/config bot-token lookup. |
| LOCAL-F26 | Stars confirmation never looks beyond the first transaction page | Fixed — Persisted Stars transaction pagination beyond page one. |

## External functional register

“Fixed” means the described code path has been repaired and covered by relevant build/runtime/SQL/control-flow checks. It does not claim every possible interleaving or every production dataset has been exercised.

| External ID | Review group | Status and disposition |
| --- | --- | --- |
| F008 | Account provisioning can succeed partially without a recoverable completion marker | **Fixed.** Required account records bootstrap with create-only/CAS writes and a completion marker. Credentials/referral use commit atomically; a later failure remains recoverable by login. |
| F011 | Ranked admission trusts raw client rating, query, counts and topic representations | **Fixed.** Server normalizes ticket counts, topic selection, rating and range from current account/category records. |
| F012 | Single-topic tickets are incompatible with compatible all-topic/multi-topic tickets | **Fixed.** Canonical topic-intersection queries work across single/all/multiple selections; verified with actual paired Nakama tickets. |
| F013 | An empty authoritative match ID is treated as a usable match-found event | **Fixed.** Missing authoritative match identity produces an explicit retry state. Nakama fallback tokens are not treated as a usable authoritative match. |
| F014 | Widening, cancellation, match-found and bot fallback do not share one current search generation | **Fixed.** Search generations fence widening, cancellation, fallback creation, joins, practice and rematches. |
| F015 | Player busy state has expiry but no match owner/heartbeat and is globally reset on startup | **Fixed.** Busy state includes owning runtime identity; create/join claims use CAS and cleanup only clears its own owner. Startup no longer clears everyone. |
| F017 | Competitive admission/join can substitute a starting rating when authoritative reads fail | **Fixed.** Unavailable or incomplete account ratings block competitive admission instead of silently substituting 1000. |
| F018 | Reconnect skips session refresh and can announce recovery after a failed match rejoin | **Fixed.** Reconnect refreshes sessions, distinguishes remembered identity from actual membership, and reports failed joins accurately. |
| F019 | Accepted challenges truncate and reconstruct opaque runtime IDs | **Fixed.** Challenges persist the complete opaque runtime ID in runtime_match_id; no fabricated node suffix. |
| F020 | Challenge acceptance has a runtime-creation crash window despite existing concurrency protection | **Fixed.** Pending challenge runtime is persisted under a lease and adopted on retry; both player owners are claimed before acceptance. Ambiguous acceptance is checked before cleanup. |
| F021 | Games can start with fewer questions than their configured contract | **Fixed.** Match start requires the configured eligible question count. Tournament timers/count limits are consistent through loading and runtime. |
| F022 | Solo recent-question exclusions exhaust small banks; PvP deliberately bypasses that history | **Fixed.** Recent history is a preference: available real questions can be reused to fill a small bank. |
| F023 | A restricted tournament pool can silently fall back to the general bank | **Fixed.** An empty or unavailable restricted pool ends the attempt explicitly; it cannot broaden to the general bank. |
| F024 | Answer identity is optional at the server boundary | **Fixed.** Answer packets require question identity and sequence at the server boundary. |
| F025 | Answer grace, phase transition and the client timer use incompatible deadlines | **Fixed.** Answer opening/deadline and client clock use the same boundary; no late-answer grace or artificial full timer reset. |
| F026 | Mode labels collapse distinct rating/reward policies into ranked | **Fixed.** Ranked, practice, bot, challenge and tournament modes remain distinct in runtime, result and client state. |
| F027 | No-show accounting depends on whether the missing opponent ever materialized as a player | **Fixed.** Never-joined and pre-question involuntary disconnects resolve as unrated no_show. Explicit surrender retains its separate policy. |
| F028 | Client result handling ignores valid zero values and has no revision-aware final replacement | **Fixed.** Zero scores survive updates; pending results can be replaced by a newer committed revision. Replay preserves tournament navigation. |
| F029 | There is no durable, idempotent accepted-match-result boundary covering required effects | **Fixed.** accepted_match_results stores immutable completion intent before effects. Receipt-backed effects and a worker repair incomplete settlement; result RPC survives runtime loss. |
| F030 | Legacy rating/stat writes overwrite newer values and administrative corrections | **Fixed.** Both participants use one versioned Nakama storage batch against latest ratings. Practice/stat/history/admin adjustment receipts prevent duplicate effects. |
| F031 | Technical cancellation is not consistently excluded from competitive accounting | **Fixed.** Technical cancellations do not grant ranked wins/losses, rating changes or normal competitive history. |
| F032 | A legacy history failure suppresses the final result after the rating changes | **Fixed.** History failure cannot suppress result delivery. Missing projections remain pending for replay. |
| F033 | Longest correct-answer streak uses the ending streak instead of the peak | **Fixed.** Longest correct-answer streak is computed from all answer runs, not the final streak. |
| F034 | A zero-question winner can receive a perfect-game statistic | **Fixed.** A perfect-game statistic requires at least one played question. |
| F035 | Legacy histories lack a complete stable match identity and repeatable write contract | **Fixed.** Private history and SQL history have stable match receipts and repeatable deduplication. |
| F036 | Rank activity and leaderboard projections can disagree with committed ratings | **Fixed.** Rank activity commits with rating receipts; leaderboard projection failures propagate into recoverable completion and reread current ratings. |
| F037 | The normal full-tournament path rejects before reaching the waitlist | **Fixed.** Full events enter the waitlist path rather than rejecting before it. |
| F038 | Waitlist ordering and promotion need atomic invariants, not merely ordered statements | **Fixed.** Tournament-row locking serializes waitlist admission, re-entry, ordering and vacancy promotion. |
| F039 | Tournament runtime creation still crosses a database/runtime crash boundary | **Fixed.** Start lease and runtime association include the intended game ordinal; only the owning runtime can update the match. |
| F040 | Saved tournament results can suppress retries of missing participant/advancement effects | **Fixed.** Result ordinal, series result and participant accounting commit together; retries can continue advancement. |
| F041 | Dead-match recovery uses short inactivity windows and can write from stale snapshots without fencing | **Fixed.** Recovery consults runtime existence and fences SQL writes by runtime/ordinal. Long-running live matches and transient lookup failures are preserved. |
| F042 | Tournament completion becomes visible before placements and entitlements are all committed | **Fixed.** Finalization tracks incomplete placements/progression/rewards and finishes only after required work succeeds. |
| F043 | Tournament reward claims are consumed before grants, and wallet/ledger writes are separate | **Fixed.** Pending/granted reward state distinguishes claiming work from payment. MMR uses a storage receipt; SQL wallet/badge grants are atomic. Legacy unknown claims require reconciliation. |
| F044 | Manual tournament scores are weakly normalized even though winner membership is checked | **Fixed.** Manual scores must be finite nonnegative integers; explicit winner slot preserves bot surrender outcomes. |
| F045 | Admin tournament cancellation changes status without resolving the running competition | **Fixed.** Cancellation resolves SQL match state and signals owning runtimes; cancellation cannot settle ordinary competitive rewards. |
| F046 | Created seasons are inactive without a complete activation lifecycle | **Gated / deferred.** Current-season discovery and create/end RPCs are unavailable. Historical admin rows remain readable. Activation workflow is deferred. |
| F047 | Match completion does not populate season rankings | **Gated / deferred.** No seasonal competition is advertised until a durable season-ranking writer exists. Lifetime ranked play remains available. |
| F048 | Season finalization marks reward distribution without an actual grant workflow | **Gated / deferred.** The application cannot call the legacy finalizer that labels distribution complete without actual grants. Season rewards remain deferred. |
| F049 | Season numbering, date/reward validation and tie rules are inconsistent | **Gated / deferred.** Season creation/finalization is gated, so concurrent numbering/date/tie defects cannot enter an enabled workflow. Full season rules remain deferred. |
| F050 | Mixed IELTS seed packs use the first question’s category for every row | **Fixed.** IELTS seed staging validates each row and assigns its own category/type. Existing live content was not reseeded. |
| F051 | IELTS import deletes existing categories’ questions before a nontransactional reload | **Fixed.** IELTS import uses a transaction, stable identities and upsert/adoption, preserving the old bank on failure. |
| F052 | The bundled bank is structurally valid but has substantial explanation and coverage gaps | **Open: editorial.** 1,119 bundled questions passed structural checks but carry 1,484 editorial warnings. Answer correctness and adequate explanations/context still need evidence-based review. |
| F053 | Question/configuration publishing lacks a cross-node revision/invalidation contract | **Fixed.** Database question revisions invalidate cached pools across nodes. New matches refresh category/config/rank settings; running matches retain frozen questions. |
| F054 | Admin bulk import can partially commit and cannot identify a repeated import as the same operation | **Fixed.** Import fingerprints make partial retry skip committed rows without duplicating or overwriting later editorial changes; responses expose skipped rows. |
| F055 | Category parent updates do not guard against self-parenting and cycles | **Fixed.** Database ancestry checks serialize parent changes and reject cycles, including concurrent updates. |
| F056 | Rank ranges can conflict through concurrent edits or activation-only updates | **Fixed.** Database constraints enforce valid, non-overlapping active rank ranges, including reactivation and concurrent writes. |
| F058 | Privileged mutations can commit without their corresponding audit record | **Fixed.** Scoped privileged SQL mutations and exact before/after audit rows commit together with operation receipts. MMR storage receipts and idempotent SQL audit projections preserve adjustment evidence. See residual scope below. |
| F059 | Featured-item replacement deletes every type before rebuilding | **Fixed.** Home publish is atomic/idempotent. Legacy featured replacement validates first and limits replacement to the requested type. |
| F060 | Admin category fallback substitutes hardcoded content for empty/error state | **Fixed.** Admin categories show actual empty/error states instead of hardcoded substitutes. |
| F061 | Per-job strictness and publication settings are stored but not enforced during execution | **Fixed.** Due AI jobs must win conditional ownership; another worker cannot execute or fail the winner’s job. |
| F062 | AI job processing has no atomic claim and can strand recurring work | **Fixed.** Per-job publication and strictness settings are respected; shared defaults do not rewrite queued intent. |
| F063 | AI spending windows omit attempts and do not reserve concurrent budget | **Fixed.** Every generation/retry/repair provider attempt reserves and records budget, including unsuccessful/invalid responses. Global/profile/category caps serialize. |
| F064 | AI publication and candidate review are not one idempotent state transition | **Fixed.** Candidate publication and its question receipt commit together and recover repeated publication/legacy orphan candidates. |
| F065 | Manual AI approval bypasses mandatory question validation | **Fixed.** Manual AI approval revalidates playable schema, citations and similarity before publishing. |
| F067 | Slow AI calls share and delay the tournament-maintenance cron loop | **Fixed.** AI provider work runs in its own Compose worker and cannot occupy the tournament maintenance loop. |
| F069 | Blocking can commit while friendship/challenge cleanup fails | **Fixed.** Blocking commits a durable cleanup job; maintenance can retry friendship/challenge cleanup after a partial failure. |
| F070 | The friends store is not cleared and generation-guarded across account changes | **Fixed.** Friends state resets on account change and ignores responses from an earlier account/generation. |
| F071 | Friends feed/search trade correctness and query bounds for ad hoc subsets | **Fixed.** Feed selection considers the complete friend set; search escapes literal wildcard characters, batches identities and exposes backend failure. |
| F072 | Report allowance is committed before the corresponding report receipt | **Fixed.** Report receipt, duplicate decision and accepted quota consumption share one atomic database operation. |
| F074 | Notification preference updates can lose opt-outs and read failures restore defaults | **Fixed.** Notification preferences use version checks/merge retries; read failure does not restore opt-ins. |
| F075 | Quiet hours are evaluated in UTC rather than an explicit user timezone | **Fixed.** Quiet-hour API explicitly uses UTC, including overnight windows; equal start/end disables the window. This is not automatic device-local timezone support. |
| F076 | Campaign cursor/locks do not provide per-recipient durable external delivery | **Fixed.** Campaign enumeration/cursors and recipient channel receipts are durable. Inbox retry is deduplicated; ambiguous Telegram delivery remains uncertain for reconciliation rather than blind resend. |
| F077 | Push-token collection is not a complete closed-browser push delivery channel | **Gated / deferred.** Unsupported background push registration now returns unavailable. In-app and Telegram channels remain separate supported paths. |
| F078 | Failure to freeze progression context is indistinguishable from progression being disabled | **Fixed.** Failure to freeze progression context raises an error and is retried instead of being treated as disabled progression. |
| F079 | Progression conditional-fetch fields are accepted but ignored | **Fixed.** Unused conditional-fetch fields are rejected; the RPC contract is a full snapshot until conditional responses are implemented. |
| F080 | Donation totals combine currencies/Stars and donor display choices split ranking identity | **Fixed.** Donation totals and rankings separate currencies/units and aggregate one donor identity; legacy cents fields explicitly mean USD. |
| F081 | Stars verification stops at the latest 100 transactions | **Fixed.** Stars reconciliation uses shared bot configuration and persists pagination beyond the first 100 transactions, with bounded work per retry. |
| F082 | The repository lacks a complete Stars pre-checkout/success ingestion and pending-invoice recovery path | **Gated / deferred.** New Stars invoice creation is explicitly unavailable until provider update/pre-checkout/reconciliation lifecycle is implemented. Existing payment confirmation stays available. |
| F083 | Generic donations are manual records, not an integrated payment capture | **Fixed.** Manual USD inputs are bounded integers; confirmation requires actor, method and receipt reference stored atomically with status/inbox. Identical confirmation is replayable. |
| F087 | Production replays all migrations and can reject newer data or reset live configuration | **Fixed.** Versioned migration runner records checksums under a session advisory lock and skips completed migrations. Untracked populated schemas require reviewed baseline evidence. |
| F088 | Runtime initialization performs ad hoc schema/data repair and continues on failures | **Fixed.** Startup requires the release migration manifest. Runtime lock acquisition no longer creates schema as a fallback. |
| F091 | Application health/status facts are synthetic, sampled or hardcoded | **Fixed.** Readiness checks the actual database/manifest; build identity is reported and sampled metrics are labelled as samples/lower bounds. |
| F092 | RPC failures use incompatible empty/error/success conventions | **Fixed.** Critical read failures throw instead of looking empty; notification JSON and analytics windows are validated. Match identity/result shape/revision are checked before state changes. |
| F094 | CI does not exercise the live database, authoritative multiplayer and fault boundaries identified here | **Fixed.** CI adds real PostgreSQL and pinned Nakama runtime checks for migrations, atomic writes, provisioning, AI and multiplayer/tournament behavior. |
| F095 | Root commands and pinned build environments do not describe the same release verification | **Fixed.** Root build includes admin; Node 24 is aligned across CI/Docker, migration entrypoints share one runner, and Compose orders startup after migration. |

## Deliberate behavior and unfinished features

- **No-show policy:** a game that never reaches a question has no ranked MMR/counter/history effect for involuntary no-show/disconnect. A tournament can still advance its bracket. Explicit surrender is separate; zero questions never count as a perfect game.
- **Seasons:** current-season discovery, creation and finalization are unavailable. Existing historical standings/admin records remain readable. Activation, seasonal scoring, stable tie/date/reward rules and actual reward delivery must ship together before enabling competition. The legacy SQL finalization function remains historical migration compatibility, not an application entrypoint.
- **Stars invoices:** creating new invoices is unavailable on server and client. Provider update ingestion, pre-checkout acknowledgement, late/abandoned invoice states and sandbox evidence are still required. Historical confirmation/pagination remains supported. No live payment was attempted.
- **Background push:** token registration is unavailable because no closed-browser delivery service exists. This does not disable in-app/Telegram notification support.
- **AI:** existing disabled flags stay disabled. Local fixtures verify scheduling, budgets and publication. Unknown provider outcomes retain budget reservations; a crash with a running job requires reconciliation before intentional retry. See [AI execution notes](AI-EXECUTION-RELIABILITY.md).
- **Quiet hours:** the chosen contract is explicitly UTC, not automatic per-device local time.
- **Editorial quality:** warning occurrences are 930 missing explanations, 182 instruction-only explanations, 186 shared short heading excerpts and 186 mixed-seed-category warnings. The importer’s mixed-category assignment defect is fixed; the seed audit still flags the mixed source packs for review. These are warning occurrences, not 1,484 independent broken answers. [Full question-level audit](audits/2026-09-19/content-quality-current.json) retains the affected records. No explanations/answers were invented and no bank was replaced.

## Migration and existing-data requirements

Nine new forward migrations were added: **065–069 and 071–074**. Migration numbering already has a gap; the runner applies exact filenames, not an assumed continuous numeric series. The full release contains 73 migration files.

| Migration | Purpose |
| --- | --- |
| 065 | Accepted match completion and history/analytics receipts |
| 066 | Content/import identity, hierarchy/rank constraints, question revisions, atomic Home publication |
| 067 | Social cleanup, report admission and notification/campaign receipts |
| 068 | Opaque challenge runtime identity and Stars pagination cursor |
| 069 | Atomic credentials/referral admission and personal referral creation |
| 071 | Tournament lifecycle, waitlist/pause/finalization and reward grant state |
| 072 | AI attempt budgets and atomic candidate publication |
| 073 | Privileged mutation/audit receipts and MMR reporting projection |
| 074 | Manual donation receipt evidence |

Follow [DATABASE-MIGRATIONS.md](DATABASE-MIGRATIONS.md). An existing application database without a ledger is deliberately refused: establish its actual deployed boundary from release/data evidence, prepare/review the baseline proof, record that baseline, then apply forward migrations and rebuild the same release. The fresh-database pass does not authorize guessing a populated database’s history.

Before release, reconcile these concrete existing-data risks:
1. Old tournament reward claims marked `legacy_unknown` need payment evidence; replaying them blindly could grant twice.
2. New rank range constraints can reject old conflicting ranges. Review those records rather than silently rewriting ranks.
3. Old category cycles, duplicate histories, incorrect seed categorization and incomplete historical tournament aggregates are not automatically proven repaired by new receipts. Inspect the actual deployed data.
4. A legacy accepted challenge with only a UUID has no provable opaque runtime suffix. The new code will not guess an identity.
5. Manual confirmations created before migration 074 retain NULL evidence. No retrospective receipt is fabricated.
6. Old AI usage overwritten/omitted by the previous code cannot be reconstructed from the new ledger; reconcile against provider billing before enabling spend.

## Remaining limits

Preferences/saved-view storage mutations and ranked-reset job orchestration retain their legacy audit paths; the new SQL audit wrapper covers the enumerated content/configuration/tournament operations, not every administrative side effect. Some create retries can still report “already exists” after the original transaction committed, although the mutation and its audit cannot duplicate.

Telegram’s ambiguous external-delivery result remains an explicit uncertain receipt for operator reconciliation. There is no claim of exactly-once delivery to an external provider.

No production database was inspected or upgraded, no app was deployed, and no live payment or AI provider request was made. Real Telegram clients, physical mobile devices, long-duration load/capacity, production rollback and editorial answer accuracy remain unverified. This report establishes the repaired behavior and reproducible local evidence; it cannot certify that every possible bug has been found.

## Reproduction and evidence

Production builds: `npm run build`. Static checks: `npm run check`. Ordinary suites: `npm run test:server`, `node --test client/tests/*.test.cjs`, `npm --prefix admin test`. CI’s runtime job documents the real PostgreSQL/Nakama invocation; optional SQL suites require explicitly disposable databases.

Original audit probes deliberately asserted the old broken behavior. They remain historical evidence and should not be used as passing regression checks for this revision. Current correctness checks live under `server/tests`, `client/tests` and `admin/src`.

Preserved final log extracts/artifact identities: [verification evidence](audits/2026-09-19/fix-verification.txt). Runtime installation/dependency semantics follow pinned Nakama 3.21.1; Telegram transaction pagination follows the [official Bot API transaction contract](https://core.telegram.org/bots/api#getstartransactions). The required checkout lifecycle is documented by [Telegram Stars payments](https://core.telegram.org/bots/payments-stars).
