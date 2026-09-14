# Local beta rehearsal — September 13, 2026

This rehearsal exercises real Nakama SDK WebSockets against a dedicated local Nakama and PostgreSQL stack. It is a synthetic integration check, separate from a human beta and its return-to-play measurements in [the beta runbook](BETA-RUNBOOK-2026-09-13.md).

## Run

Use Node 24 with the installed server/client dependencies. The dedicated stack is defined in `docker/docker-compose.beta.yml`; it uses this checkout's built runtime, newly generated local credentials in ignored `logs/beta-local.env`, and a separate PostgreSQL volume. The existing development stack on ports 7350/5433 is unrelated and is never a rehearsal target.

Before starting the harness, build the server, start the dedicated services, verify their published loopback ports, and create the beta database marker `local_beta_rehearsal_guard(stack_id text PRIMARY KEY)` with the single stack ID `beneficial-knowledge-beta-2026-09-13`. The root setup used a restored local snapshot. Database content is not reset by the harness. Authentication keys must come from the dedicated environment file; neither the harness nor the runner merges frontend or production environment files.

```sh
node scripts/beta-rehearsal-local.cjs --run --size 8 --events 2 --matchmaking --reconnect
```

The runner defaults to eight actors and one event. `--events` accepts one or two; per-event `--size` accepts 8/16/32/64/128, with a maximum of 128 total actors. `--timeout-ms` bounds each scenario to 90 seconds–15 minutes (default 12 minutes). Cleanup gets a separate bounded opportunity to drain active owned rooms. The wrapper has a final watchdog; if forced termination interrupts cleanup, keep the manifest and run its individual cleanup command.

Both API and database hosts are hardcoded to `127.0.0.1`. `--api-port` accepts only 7360 and `--db-port` only 5443. The database marker is checked before creating fixtures, and the API must return the same manifest-owned category ID before play begins. Calling either executable without `--run` or `--cleanup` is a no-op and does not read credentials or connect.

An individual event can be rehearsed with:

```sh
node server/scripts/load-tournament-local.cjs --run --size 8 --matchmaking --reconnect
```

## Scenarios and assertions

Each event owns its accounts, category, three synthetic questions and BO1 single-elimination tournament. Each question has a different difficulty label and the same known fixture answer; this tests protocol behavior, not content quality. No bot filling, force-reporting, rule changes, global database reset or remote load is performed.

1. Authenticate all actors and open SDK WebSockets, with at most eight concurrent authentication operations per event.
2. Wait for the existing category caches to expire. Verify that the API sees the same fixture category as PostgreSQL.
3. With `--matchmaking`, enqueue one actor and cancel its ticket, then enqueue every actor in the isolated category. Each pair must receive an authoritative runtime, finish a three-question ranked game, agree on the winner and persist exactly one history row.
4. Register all actors, start the tournament, and play each bracket round concurrently. Simultaneous start requests from both opponents must resolve to the same runtime. All actors remain connected between rounds.
5. With `--reconnect`, disconnect one first-round actor on receipt of its first question, wait 500 ms, create a fresh SDK socket and rejoin the same match. The server must restore the same question ID and question number before the actor answers. The actor must finish the game with the expected result.
6. Replay submitted answers and verify one series result and one durable history row per game. Each tournament must finish with one champion and exactly `size - 1` completed bracket matches. An active-runtime audit checks for unexpected rooms in the owned category.
7. For two events, the recorded opening-round intervals must overlap. Both individual outcomes and fixture cleanup must pass before the aggregate report can say `passed`.

## Evidence and measurements

Each run produces ignored `logs/beta-rehearsal-<id>-report.json` plus one log, manifest and report per event. Keep these together when sharing measurements internally; manifests contain fixture identifiers but no session tokens or credentials.

- Queue wait is elapsed wall time from the enqueue request until the actor's matched callback. It includes admission and the local matchmaker scheduling interval. It is not the waiting time experienced by real users arriving independently.
- Operation latency reports contain count, failures, p50, p95 and maximum for each operation and event. Percentiles use nearest rank and include failed timed operations. Do not average event percentiles to derive a combined percentile.
- Recovery time is disconnect initiation through receipt of the restored question, including the intentional 500 ms outage. Recovery is required once per event when enabled.
- `openingRoundOverlapMs` measures the intersection of the events' first-round intervals after joins until completed outcomes. It demonstrates overlapping event execution, not a production concurrency ceiling.
- Completion is checked against database outcomes and both clients' received results. `durableHistoryRows` includes matchmaking games as well as tournament games; bracket-match counts are separate.
- A failed scenario, incomplete cleanup, child termination or missing two-event overlap produces a failed aggregate report. No failure is silently classified as a passing game run.

## Measured runs

All three reachable stages completed with zero client/RPC failures and verified fixture cleanup. Each stage used two concurrent events and one intentional recovery per event. Latencies below are per-event p95 values, not combined percentiles.

| Report ID | Synthetic clients | Bracket + ranked games | Opening-round overlap | Queue p95, event 1 / 2 | Recovery, event 1 / 2 | Total wall time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `196b34a7` | 16 | 14 + 8 | 9,718 ms | 478 / 479 ms | 507 / 506 ms | 124.0 s |
| `014d24ee` | 64 | 62 + 32 | 9,927 ms | 1032 / 993 ms | 505 / 504 ms | 146.7 s |
| `142ab744` | 128 | 126 + 64 | 9,941 ms | 1096 / 1061 ms | 506 / 507 ms | 158.7 s |

Each result is saved in `logs/beta-rehearsal-<report ID>-report.json`, which embeds the individual event reports. The 500 ms intentional outage is included in recovery times; the 62-second cache warmup and SDK timer shutdown are included in total wall time.

The earlier `2444b080` invocation failed during database preflight because published ports were unreachable with the initial internal Docker network. It created no fixture accounts/content/events. The dedicated network was changed to a bridge with loopback-only port bindings; external integrations and cron remained disabled. This setup failure is retained separately and is not counted as a completed game rehearsal.

The final stage connected 128 synthetic SDK clients across two full 64-player tournaments. Each opening round had 32 owned runtimes, and the opening-round intervals overlapped for 9,941 ms. All 190 ranked/tournament games persisted once; both clients received each result. The 1,140 original answer submissions and 1,140 replay submissions across the two events produced exactly 380 result messages. Both event reports have zero client errors and zero failed timed operations, and cleanup verified no owned users, events, categories or questions remained. This is the largest completed stage in this rehearsal, not a measured system maximum.

The tested versions were Node 24.16.0, Nakama 3.21.1, Nakama JavaScript SDK 2.8.0, PostgreSQL 15 and node-postgres 8.16.3, using the checkout's rebuilt server runtime.

During the 128-client stage, ten Docker point samples from 18:14:28–18:15:13 UTC covered ranked play and tournament rounds 1–4. The highest observed samples were 55.85% CPU and 575.7 MiB of a 1 GiB limit for Nakama, and 29.72% CPU and 455.9 MiB of a 768 MiB limit for PostgreSQL. Nakama was limited to two CPUs and PostgreSQL to one. These are sampled values, not continuously measured peaks or a production sizing recommendation. Evidence: `logs/beta-rehearsal-142ab744-resources.json`.

## Cleanup

Normal completion and caught failures clean only manifest-owned fixtures. Cleanup checks the stack marker, event/category/question ownership and account identities, waits for owned active rooms to terminate, and deletes the owned event/content/accounts and associated test records. It marks cleanup complete only after verifying those entities are absent. A retry accepts already-deleted accounts but rejects changed identities.

If the process is forcibly stopped, retain the manifest and run:

```sh
node server/scripts/load-tournament-local.cjs --cleanup logs/tournament-load-<id>-manifest.json
```

Use the same dedicated environment and stack. A room that fails to quiesce leaves the fixture intact for a later cleanup retry. Legacy v1 manifests from the old development-stack harness are deliberately not accepted by the guarded beta harness.

## Limits

This harness uses synthetic SDK clients on loopback, three-question BO1 games, deterministic correct/incorrect answers, and one short disconnect per event. It does not render browsers, test mobile packet loss or background suspension, measure prolonged churn or establish sustained production capacity. Its explicit SDK socket replacement checks server rejoin behavior; the client application's automatic reconnect and handshake coordination require their separate tests. There are no human beta participants or retention observations in these reports.

`node --test server/tests/beta/rehearsal-options.test.js` covers argument bounds, target restrictions, report outcomes, percentile calculation and cleanup ownership. `node --test client/tests/nakama-connection.test.cjs` covers the existing application connection handshake coordination. The older `scripts/tournament-128-bench.mjs` is an admin force-reporting simulation and is not used as WebSocket capacity evidence here.
