# Fair-play administration

## Navigation and reading workflow

Add a `Fair play` entry beside Matches/Reports, with list `/fair-play` and stable detail `/fair-play/:id`. Both require `fair_play.view`. Use the existing route registry for navigation, command palette, breadcrumbs, and route guards. Preserve list filters on return. Evidence and names are rendered as text, never HTML.

Use flat rows, subtle dividers, clear status accents, and visible hover/focus states. List columns: player, reason summary, priority, case status, assigned reviewer, newest evidence/update time. Filters: New, In review, Monitoring, Closed (plus All if useful). Fetch bounded pages; no client download of the full population. Distinguish loading, no matching cases, permission denied, source unavailable, and scanner stale states. Show data freshness even when the list is empty.

Detail includes player/profile link; status/assignee; explanatory signal counts and thresholds; the evidence time window; actual match outcomes and gains with match/opponent links; reviewer notes and chronological events; and review controls. Explain that a flag is a request for review and does not itself affect the player. Put detailed detector limitations in expandable Rules/Evidence details. Do not display a made-up cheating percentage or expose private evidence to player APIs.

## Review state and permissions

| Action | Required permission | Behavior |
|---|---|---|
| Read list/detail | `fair_play.view` | Private admin evidence only |
| Claim / release own claim | `fair_play.review` | Atomic owner change; cannot steal another reviewer's claim |
| Add note | `fair_play.review` | Append-only attributed event; reason required |
| Monitor until a future date | `fair_play.review` | Record reason/date; no gameplay effect |
| Clear | `fair_play.review` | Close with `cleared` finding and exact reviewed evidence revision |
| Confirm concern | `fair_play.review` | Close with `confirmed` finding; no automatic ban/deduction |
| Reopen closed case / override ownership | `fair_play.manage` | Super-admin operation, explicit reason, immutable event |
| Ban / adjust rating | Existing account permissions | Navigate to existing separately audited account controls |

Statuses: `open`, `reviewing`, `monitoring`, `closed`. Resolutions: `cleared`, `confirmed`, or null. Confirmation means the reviewer recorded a concern; it is not a statement that a separate account action succeeded. Keep formal season review entirely separate.

Mutations carry a client operation UUID, expected case revision, expected evidence revision, action, and reason (bounded plain text). Monitor additionally supplies a valid bounded future timestamp. All state changes require fresh server authorization. The transaction validates transitions/ownership, compare-and-swaps revisions, saves the operation receipt, and appends immutable case and shared admin-audit records atomically. Reusing an operation UUID with a different actor/request must fail. Retrying identical input after lost acknowledgement returns the prior committed result without a second note/event.

Two reviewers must not overwrite each other. New material evidence while a decision form is open invalidates that decision and prompts a refresh. A failed refresh after a successful save must show the saved result with refresh pending, rather than claiming failure or resubmitting under a new UUID. Keep the same operation identity for uncertain retries. On a revision conflict, refresh the detail and require the reviewer to inspect the new evidence before retrying.

## API contracts

Agent 3 owns the concrete Zod schemas in `admin/src/domains/fairPlay/contracts.ts` and matching server DTOs. Publish exact exports to the parent early. Contract minimums:

- `admin_fair_play_list`: bounded status filter, keyset cursor, limit; items, next cursor, scanner health (last success, pending/lag if measured, safe failure status).
- `admin_fair_play_get`: case identity; summary; reason/signal evidence; completed match rows; immutable events/notes; scanner freshness.
- `admin_fair_play_review`: id, operationId, expectedRevision, expectedEvidenceRevision, action, reason, optional monitorUntil; committed updated detail or typed conflict/permission/validation error.
- Internal cron RPC `_cron_fair_play_scan`: runtime HTTP service key only, bounded scan/refresh, durable health updates; never callable by ordinary player JWT.

Summary fields include id, userId, username/display name, status, priority, signal keys/counts, match count, revision, evidence revision, assignedTo, createdAt, updatedAt, resolution, monitorUntil, and previous case link when applicable. Evidence records include immutable match identity, original completion time, opponent/account creation context, outcome/reason, rating scope and actual committed gains. Account names may reflect current display data; source match facts must remain immutable.

Use account-and-capability-scoped query keys. Reject/cache-discard a late response after logout or permission change; clear private cache on authentication loss. Route guards are not a substitute for RPC authorization. Reuse shared RPC error handling and accessible form controls.

## Evidence lifecycle and operational limits

Case evidence can grow while open without replacing prior events. Closed evidence remains inspectable. Deduplicate by source identity and version; acknowledged evidence must not create the same case again. A follow-up requires genuinely new qualifying source matches, and references the earlier decision.

A bounded source scan and bounded per-subject analysis prevent one busy player or malformed row from exhausting a cron call. Record unavailable/truncated evidence explicitly. Health reflects real completed worker calls and must never imply current coverage from an old heartbeat. A deployment with a missing cron caller is incomplete and must be caught by verification.

This release offers existing profile action links rather than a new cross-ledger rollback button. If an admin adjusts global rating, that existing control's scope remains explicit. No case action changes topic qualification, peak ratings, archived seasons, or published tournament eligibility.

The implemented scanner handles at most 100 discovery rows, 20 sources, 10 player analyses and 20 due monitoring cases per invocation. A player with more than 400 facts in the seven-day window remains pending rather than being classified from an incomplete denominator. Health includes source and player backlogs. Review history displays the most recent 200 events; the full immutable history remains stored.

Pending review requests survive a page reload in actor-scoped session storage, retaining the exact operation UUID and payload. New decisions are blocked after a failed evidence refresh; an uncertain request can still be retried to recover its committed receipt.
