# Admin tournament diagnostics

Show actual tournament progress, player readiness, runtime health and actionable explanations on the admin tournament detail page. Viewing diagnostics must never run maintenance or change competition state.

## Shared implementation contract

Extend `admin_get_tournament_progress_snapshot` without removing its existing tournament, summary or rounds fields. Add:

```ts
checkedAt: string; // ISO
lastProgressionAt: string | null;
readinessTimeoutMs: number;
matches: Array<{
  id: string;
  bracketType: string;
  roundNumber: number;
  matchNumber: number;
  status: string;
  bestOf: number;
  seriesGameCount: number;
  seriesWinsPlayer1: number;
  seriesWinsPlayer2: number;
  player1: { id: string; displayName: string; isBot: boolean; ready: boolean; status: string } | null;
  player2: { id: string; displayName: string; isBot: boolean; ready: boolean; status: string } | null;
  readyAt: string | null;
  startedAt: string | null;
  lastActivityAt: string | null;
  runtimeId: string | null; // excludes internal starting placeholder
  runtimeState: 'live' | 'missing' | 'unknown' | 'starting' | 'none';
  condition: string; // machine code, UI uses server explanation
  severity: 'info' | 'warning';
  explanation: string;
}>;
locks: Array<{ key: string; expiresAt: string; active: boolean }>;
recovery: { allowed: boolean; explanation: string };
```

All persisted bracket rows are included so round counts and filters are complete at 128 entrants. Only active real runtime IDs are checked through `matchGet`; lookup errors mean unknown, not missing. Ordinary future-round empty slots are expected waiting, not stuck. Paused events explain intentional waiting and cannot recover until resumed. Readiness deadlines come from current server constants, without introducing admin rule changes.

New `admin_recover_tournament_progress`, super-admin only, `{tournamentId}` request. Run only the existing bounded tournament-scoped maintenance under its established locks after validating the event is in progress. Do not call global no-show/start repair, reset runtimes, alter scores, invent winners or force forfeits. Audit the request. Return `{success: true, message: string, snapshot: <same diagnostics shape>}`. Say a pass was requested and report current state, never promise a stuck match was fixed when maintenance found no work or its lock was busy. Repeat requests must retain existing maintenance idempotency.

## Admin presentation

Place a Tournament diagnostics panel near the detail-page summary, with progress counts, issues/readiness/live/all filtering, player search, explicit snapshot time, round context, series score, timestamps and readable explanations. Preserve current data on refresh failure with a stale-data warning. Poll every 15 seconds while visible and refresh on focus; manual refresh is available. Avoid 255 expanded rows by paging the filtered result. Provide a clearly described Run progression check action for authorized super-admins, using the existing confirmation and toast patterns. Disable duplicate and competing event mutations while it runs.

The root agent owns admin contracts/API integration and browser QA; the presentation agent owns its new component and detail-page placement; the server agent owns diagnostics/recovery production code; the regression agent owns server diagnostics/recovery tests.

## Delivered behavior

The panel sits beneath the tournament summary cards. It shows attention, ready, live and resolved counts, four match filters, player/match search and 12-row pages. Match rows include series score, readiness, bracket/round context, the server explanation and expandable IDs/times. Coordination leases are expandable and distinguish active from expired. The timestamp labelled Last scheduled progression check is the existing scheduler sweep marker; it is not proof that a round advanced.

The snapshot reads all bracket rows and derives counts from that same set. A runtime lookup failure is unknown rather than missing. Empty future rounds remain normal waiting; when no playable matches remain after recorded results, one row explains pending progression or completion. The warning threshold respects the normal maintenance window and recent results. Cancelled readiness with neither player ready and no clock is an expected wait.

Only an explicit, authorized progression check runs maintenance. Its audit must persist before maintenance begins. Paused and inactive events reject recovery. Existing leases and tournament rules control any advancement; the action does not reset game runtimes or force human scores/forfeits. The response acknowledges the request and tells the admin to inspect the refreshed state, including when no work was eligible or a lease was busy. A post-action refresh failure explicitly says the request already ran. The admin never automatically retries the mutation and reconciles the event and diagnostics after either success or failure.

Live verification exposed Nakama timestamps that Goja could not parse. All six SQL timestamp projections now return UTC ISO text, including readiness/activity/completion times and lease expiration. Genuine SQL nulls remain null; a malformed nonnull value fails the snapshot visibly. PostgreSQL evidence includes timezone conversion and millisecond preservation in `logs/tournament-diagnostics-timestamp-sql.log`.

The surrounding admin header now uses compact controls and progressively reveals account metadata to fit tablet widths. Command and logout controls retain accessible names at narrow widths.

## Verification

- `server/tests/tournament/tournament-admin-diagnostics.test.js`: 34 tests covering read-only diagnostics, permissions, runtime states, full 127/254-row brackets, exact event/match lease scope, readiness, paused/closed states, pending progression, actual maintenance integration, repeat recovery, audit failure and post-action snapshot failure. Timestamp projection regression was RED before the conversion and GREEN afterward.
- `admin/src/domains/tournaments/progress.test.tsx`: eight tests covering polling/focus, suspended background polling, stale snapshot retention and retry, event isolation, missing IDs, mutation reconciliation and response validation. Seven existing admin tournament API regressions also pass.
- `logs/tournament-diagnostics-browser.cjs` uses two temporary device accounts and owned controlled 128-slot and eight-slot events for real RPC and browser checks. It verifies read-only snapshots, timestamp/lease preservation, role/status guards, filters, pagination, series/readiness details, responsive layout and axe checks, and the visible progression confirmation/cancellation flow. Fixtures are removed in `finally`; the local cron is restored after isolating the manual progression check from scheduled advancement.

The controlled display fixture is for diagnostics coverage. It is separate from the earlier 128-session network load test and is not another capacity claim.
