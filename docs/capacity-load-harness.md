# Isolated capacity harness

`server/scripts/capacity-fixture.cjs` creates a fresh synthetic category and
tournaments in the disposable local stack. `server/scripts/capacity-load-local.cjs`
authenticates one real bridge account and opens one Nakama socket per player. It
uses the production matchmaker, tournament ready/start RPCs, and authoritative
answer protocol. Both scripts require the `local_capacity_guard` marker and use
loopback API, Postgres, and metrics ports 18350, 55439, and 19100.

The fixture generator accepts `--run --events 0..20 --size 8|16|32|64|128`
and `--output PATH`. It creates 30 active questions in one category, with three
questions per match and a 200-second answer window. It does not create players
or clean up data; use a fresh fixture for each tournament stage and dispose of
the local stack afterward. The capacity harness currently requires 128-player
tournaments and `events × 128 ≤ users`. `--users` counts active players;
`--idle-users` adds authenticated, connected spectators who do not enter a game.
The revised large scenario uses 20 tournaments × 128 entrants (1,280
first-round matches), 2,440 matchmaking players (1,220 matches), and 5,000
idle sockets. It requires exactly 10,000 concurrent sockets and 2,500
simultaneous fully joined games, then plays tournament rounds 2–7, producing
3,760 completed games, 7,520 progression sources, and 2,560 granted
MMR-only tournament claims with receipts.

New tournament fixtures pay small MMR-only rewards: 5, 3, 2, 1, and 1 points
for first, second, third, top-eight, and participation placements. There are
no coin, badge, or external payment rewards. Each fixture declares one
expected claim per human entrant. The harness checks the exact granted-claim,
distinct recipient, and idempotent storage-receipt counts after all rounds.
Older fixtures without reward expectations remain readable.

Set `POSTGRES_PASSWORD`, `NAKAMA_SERVER_KEY`, `ADMIN_LOGIN_TOKEN`, and
`ADMIN_TELEGRAM_IDS` in the process environment, or pass an environment file
with `--env-file`. A stage can be run with:

```sh
node server/scripts/capacity-fixture.cjs --run --events 2 --size 128 --output logs/capacity/stage1000-fixture.json
node server/scripts/capacity-load-local.cjs --run \
  --fixture logs/capacity/stage1000-fixture.json \
  --users 1000 --tournaments 2 --workers 4 \
  --report logs/capacity/stage1000-report.json
```

The 10,000-socket stage must run in the shared container network namespace so
loopback reaches the isolated stack and the wider ephemeral port range is
available. Host execution is suitable for the 100- and 1,000-user stages.
With the four synthetic credentials exported in the shell, a protected full
attempt uses the same fixture and harness in a 2 GiB Node container:

```sh
docker run --rm --name beneficial-knowledge-capacity-generator \
  --network container:beneficial-knowledge-capacity-network \
  --memory 2g --cpus 2 -v "$PWD:/workspace" -w /workspace \
  -e POSTGRES_PASSWORD -e NAKAMA_SERVER_KEY \
  -e ADMIN_LOGIN_TOKEN -e ADMIN_TELEGRAM_IDS node:24-alpine \
  node server/scripts/capacity-load-local.cjs --run \
  --fixture logs/capacity/stage10000-fixture.json \
  --users 10000 --tournaments 20 --workers 8 \
  --hold-ms 190000 --socket-hold-ms 60000 --max-nakama-rss-mib 5500 \
  --report logs/capacity/stage10000-report.json
```

Defaults: 8 workers, 160 actors per ramp batch, 250 ms between batches, 16
concurrent auth/connect tasks and 16 game tasks per worker, 150,000 ms before
an unanswered question is submitted, 60,000 ms of verified peak overlap, a
20-minute overall deadline, and 1,000 ms metric sampling. Teardown closes
eight sockets per worker every 100 ms; with eight workers, this bounds planned
disconnects to about 640 per second. Flags are
`--workers`, `--idle-users`, `--ramp-batch`, `--ramp-ms`, `--auth-concurrency`,
`--task-concurrency`, `--disconnect-batch`, `--disconnect-interval-ms`,
`--hold-ms`, `--peak-hold-ms`, `--socket-hold-ms`,
`--matchmaker-window`, `--matchmaker-batch`,
`--timeout-ms`, and
`--sample-ms`. `--max-nakama-rss-mib` defaults to 4,500 MiB: the harness
stops issuing new game commands and writes a failure report if Nakama's
Prometheus resident-memory gauge reaches that value. The API/DB/metrics port
flags are accepted only at the pinned
local port values. Individual worker commands have a 120-second limit, except
large matchmaking enqueue partitions, which scale with the number of 16-task
waves up to 10 minutes and remain inside the overall deadline;
category visibility waits up to 66 seconds; each bracket round waits up to
90 seconds to become ready and 90 seconds for client results; final durable
checks poll up to 120 seconds within the overall deadline.

By default the matchmaker enqueues all active non-tournament players as a
burst. `--matchmaker-window 256 --matchmaker-batch 128` instead submits at most
256 unmatched tickets globally and waits for real matched notifications before
the next 128-ticket batch. This bounds the live matchmaker index while retaining
production matchmaking and exact overlap checks. The 15-second progress lines
show queued, matched, pending tickets, joined/live games, sessions, heartbeat
timeouts, disconnects, reconnects, and errors. A heartbeat timeout fails a run
even if the SDK subsequently reconnects.

`--socket-hold-ms` defaults to zero. Set it on a large run to separately prove
that every client socket and the server's session gauge stay at the requested
total connected user count before matchmaking and tournament starts. The report records this
duration separately from the simultaneous-match hold. A missing or stale
server metric does not count toward either hold.

For 20-event runs, every round starts four-event waves with one globally
bounded ready/start worker command per wave. The harness starts the next wave
without waiting for the prior wave's game results, then waits for all event
results before advancing to the next round. This limits initial RPC pressure
and avoids serializing 20 events by each game's duration. Use `--hold-ms
190000` for large ramps while keeping the
60-second live-overlap requirement.

An optional native Windows Nakama lab target uses `--native-windows` on both
the fixture generator and harness. It pins the API to loopback port 18450,
metrics to 19110, and the same guarded PostgreSQL port 55439; arbitrary ports
remain rejected. If that metrics endpoint lacks `process_resident_memory_bytes`,
run a separate process-memory watchdog and pass `--external-rss-guard`. Only in
that mode may `--max-nakama-rss-mib 0` disable the harness's own RSS threshold.
For the 2,500-game native target, use a fresh 20-event fixture and run the
harness with `--native-windows --users 5000 --idle-users 5000 --tournaments 20
--matchmaker-window 256 --matchmaker-batch 128 --socket-hold-ms 60000
--peak-hold-ms 60000 --hold-ms 190000`; retain the external machine watchdog.

Peak overlap counts a match only after two distinct actors have successfully
joined the same runtime and neither has received an end result. The hold also
requires all requested actors to be paired exactly once and connected, with
Nakama's session gauge exactly at the requested socket count and its
authoritative-match gauge at or above the active match target throughout the sampled
window. The JSON report
contains per-phase latency percentiles, queue time, answer and question
latency, errors, disconnects/reconnects, peak counts, periodic server gauges,
and durable history, bracket, reward, and progression counts. Failed stages
also collect a partial durability snapshot before closing workers. It contains no
sessions, authentication tokens, player IDs, or raw answers.

Measured stages on 2026-09-23:

| Stage | Live peak and hold | Game/tournament outcome | Result |
| --- | --- | --- | --- |
| 100 users, no events | 100 sockets, 50 games for 60 seconds | 50 durable game histories | Passed; zero client errors |
| 1,000 users, two events | 1,000 sockets, 500 games for 60 seconds | 626 histories, 254 completed bracket games, two champions | Failed final progression check: 11 `source_hash_conflict` and five blocked pending sources out of 1,252 |
| 100 users, lean runtime | 100 sockets, 50 games for 60 seconds | 50 histories; 100 of 100 progression sources terminal | Passed; zero client errors |
| 1,000 users, combined lean/fixes | 1,000 sockets, 500 games for 60 seconds | 500 first-wave histories and 1,000 applied progression sources; round 2 started | Failed two round-2 joins while prior authoritative match ownership remained live |
| 1,000 users, ownership handoff + rewarded fixture | 1,000 distinct sockets, 500 games for 60 seconds | All 626 histories, two completed events, 256 MMR claims and receipts, 1,252 terminal progression sources | Passed; zero client errors/reconnects |
| 3,000 users, 20 events, initial scheduler | 3,000 distinct sockets, 1,500 games for 60 seconds | First wave durable; remaining rounds were being processed four events at a time | Gracefully stopped after peak to replace serial round scheduling; partial report only |
| Native Windows 10,000 active, first attempt | 10,000 sockets held 60 seconds; 1,297 server games at failure | Burst ready RPCs produced 128 transport failures | Failed; no 5,000-game claim |
| Native Windows 10,000 active, second attempt | 10,000 sockets held 60 seconds; 2,196 live games at failure | 120-second harness enqueue-batch timer expired artificially | Failed; timer now scales to 10 minutes |
| Native Windows 10,000 active, long attempt | 10,000 sockets held 60 seconds; 3,225 fully joined live games at peak | 2,933 enqueue socket-response timeouts, 2,481 disconnect/reconnect events, 2,482 SDK heartbeat warnings | Failed stability and 5,000-game target; paced ticket mode added |
| Native Windows 5,000 active + 5,000 idle, paced tickets | 10,000 sockets held 60.46 seconds; 2,500 fully joined live games held at least 60.30 seconds | All 3,760 histories, 20 completed events, 2,560 placements/claims/receipts, 7,520 terminal progression sources | Passed harness checks; zero client errors, disconnects, reconnects, or heartbeat timeouts |

The original 1,000-user result is in `logs/capacity/stage1000-report.json`.
The progression source-hash fix was included in the later 1,000-user run. Its
first wave passed and no source-hash conflict occurred, but two second-round
joins failed; `logs/capacity/stage1000-fixed-report.json` includes a post-run
isolated-DB durability snapshot. The ownership transition fix passed a fresh
fixture in `logs/capacity/stage1000-handoff-report.json`, including full
tournament completion and MMR-only reward durability.
The partial 3,000-user report is `logs/capacity/stage3000-report.json`. Its
1,500-game peak was verified, but it is not a completed-tournament result.
The revised stage report is `logs/capacity/stage2500-stable-report.json`. Peak
Nakama RSS was 8,309.95 MiB. The native server log had five ERROR records,
including two progression cron HTTP timeouts during answer release; durable
polling ultimately found every progression source terminal. The passed harness
result therefore establishes the stated client, match, and database outcomes,
not an error-free server log.
At 100 sessions and 50 active games, the old Nakama entrypoint used
467.7–489 MiB of container memory during the sampled hold; the lean entrypoint
used 363.3–422.1 MiB. The old monitor did not capture a clean 100-session,
zero-match baseline, so these are absolute live-load comparisons rather than
per-match memory estimates.
