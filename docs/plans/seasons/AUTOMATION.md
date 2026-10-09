# Season administration automation

Implemented October 9, 2026 and [deployed October 10](../../VPS-DEPLOYMENT-2026-10-10.md); see [verification evidence](VERIFICATION.md#season-administration-automation--october-9-2026). This extends the shipped season and online-final engines. It does not change ordinary ratings or start a live competition during deployment.

## Normal administration

Create a season by choosing an eligible topic and local dates. Use the approved competition defaults, automatically assigned matching rewards, and an optional final. Save for review once, inspect the exact dates and rewards, then schedule the season and final together. Existing detailed controls remain available under Advanced.

The server assigns the first unused reward theme in catalogue order, then the least recently assigned theme. Non-cancelled saved drafts reserve themes. Cancelling an unpublished draft releases its reservation; publicly promised themes remain in rotation history even after cancellation or archival; refresh, repeated requests, and concurrent administrators cannot silently change a saved assignment. A deliberate theme override replaces the complete pack; custom existing rewards remain intact. The pack includes participation and placement cosmetics using the existing qualification and minimum-field rules. Grants still happen automatically after finalization, including for offline recipients.

Saving the review records rules, final configuration, recurrence intent, revisions and dependency hashes. Publication uses one database transaction and an idempotent receipt. A changed rule, final, question bank, expired review or failed final publication rolls back the whole scheduling operation. Ordinary actions get meaningful generated audit reasons; exceptional actions retain their explicit reasons and permissions.

An online final defaults to automatic qualification, invitations, bracket creation, scheduled start and results publication. Students still accept their own invitations. Select an approved private question bank inline; remember the successful choice for the same topic. Missing or insufficient content blocks publication with a useful message. In-person results and physical prize handover remain human tasks.

## Recurrence and recovery

Monthly recurrence is explicitly opt-in at the reviewed scheduling step. Freeze the approved template, timezone and original calendar anchor. Each period starts on the original local day/time (clamped only within shorter months) and ends one local day before the following start. This leaves a settlement gap and avoids 30/42-day drift. Final dates preserve the approved local offsets after the season end.

Prepare at most one upcoming draft per series, seven days before its start. Publish only after the predecessor is finalized/archived, the service and worker are ready, and all season and final dependencies validate. Never silently enable paused service controls, clear reviews, invent content, skip a missed start or replace an administrator's edited draft. Persist the blocking reason and retry transient readiness failures with bounded work. Pause/resume is explicit, audited and revision checked; pausing recurrence does not cancel an already published season. A cancelled predecessor requires operator attention.

Normal overview shows scheduled, playing, settling, reward delivery and final progress, with actionable attention items. Worker internals, ledgers and technical identifiers stay in Advanced. Initial service enablement is one explicit administrator action; emergency switches stay available. RSVP reminders use durable deduplicated in-app notices.

## Implementation sequence

1. Shared presets and catalogue rules; additive workflow/rotation/series storage and transactional SQL orchestration.
2. Strict permission-checked RPC contracts, bounded recurrence maintenance, reminders and status queries.
3. Concise setup, local date handling, exact review, unified scheduling, recurrence controls and simplified overview.
4. Review all changes against immutable-contract, concurrency, retry and authorization requirements.
5. Unit/contract checks plus real isolated PostgreSQL and Nakama scenarios; browser checks at narrow mobile and desktop sizes, keyboard interaction and reload/retry behavior. Run project-required checks and record evidence.

## Acceptance cases

- Ordinary creation requires no reward selection, technical rule edits, manual job operation or duplicate final publication.
- Save/reload preserves the assigned theme. Simultaneous saves rotate deterministically; retries produce one draft/series/publication.
- Cancelled drafts release unused reservations. Existing custom rewards and published rules survive unchanged.
- Invalid final content, changed dependencies, stale revisions and expired reviews publish neither half of the competition.
- Unsaved browser recovery retains its original season and final revisions. Reloading after another admin or Advanced edit holds the local draft until the latest setup is explicitly loaded; caches without known revisions cannot overwrite saved rules.
- Same-transaction preparation and review select the newest saved revision. A monthly worker waiting for publication locks rechecks the approved generated revision before saving or publishing.
- Local input works across UTC offsets and daylight-saving transitions; duplicate drafts preserve duration and final offsets. Automatic duplicates receive a new theme; selected themes and custom rewards retain their approved mode. Duplicating does not opt into recurrence. Month-end/leap-year recurrence returns to its original anchor without overlaps.
- Worker restarts and repeated ticks produce one successor, one final and one set of grants/notices. Service pause, unresolved predecessor, cancellation, missed start and manual draft edits produce visible, recoverable attention.
- Pausing/resuming recurrence is authorized and audited. No test fixtures, feature activation or public seasons are introduced into production.
- Existing scoring, qualification, integrity review, offline reward ownership, online invitation/decline/reserve/start/results and physical-prize accounting continue to pass their regression checks.

## Operational boundaries

Only one monthly series runs at a time, matching the existing single competition slot. Each series retains its approved template; editing one generated draft does not rewrite future periods. Reschedule and explicitly review a missed or edited successor, or pause the old series and approve a new one. A cancelled predecessor or successor stays blocked even after archival.

The current default is a 30-day single season. Selecting monthly recurrence uses the original local calendar anchor and the one-day settlement gap instead. Existing drafts keep their published or saved rules. Online finals require fresh private content and players' own RSVP; insufficient attendance cancels the final without inventing a champion. Physical prizes and in-person attendance/results remain explicit organizer work.

Migration 140 preserves the private-question eligibility contract while resolving visibility once per topic. Migration 142 routes reminders to the historical season's Finals section. Migration 143 preserves cancellation when monthly predecessors or successors are archived. None of these migrations enable service controls or publish an existing draft.

Migration 144 closes the concurrent-edit publication gap and makes review selection deterministic across repeated reviews within one transaction. It and the updated admin recovery behavior are included in the October 10 deployment. The earlier local review evidence remains in [Verification](VERIFICATION.md#automation-review-fixes--october-9-2026-not-deployed).
