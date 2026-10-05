#!/bin/sh
set -eu
: "${NAKAMA_HTTP_KEY:?A runtime service key is required}"
notification_host="${NAKAMA_HOST:-nakama}"
notification_port="${NAKAMA_PORT:-7350}"

# Each job has one serial loop. A slow Telegram request must not hold reminders,
# community updates or cleanup behind its timeout. No overlapping retries.
run_job() (
  job="$1"
  interval="$2"
  active_pid=''
  trap 'trap - TERM INT; if [ -n "$active_pid" ]; then kill "$active_pid" 2>/dev/null || true; wait "$active_pid" 2>/dev/null || true; fi; exit 0' TERM INT
  while true; do
    curl --fail --silent --connect-timeout 3 --max-time 15 \
      --request POST --url-query "http_key=${NAKAMA_HTTP_KEY}" \
      --header 'Content-Type: application/json' --data '""' \
      "http://${notification_host}:${notification_port}/v2/rpc/${job}" >/dev/null 2>&1 &
    active_pid=$!
    if ! wait "$active_pid"; then
      echo "Notification job ${job} will retry next cycle." >&2
    fi
    sleep "$interval" &
    active_pid=$!
    wait "$active_pid" || true
    active_pid=''
  done
)

worker_pids=''
stop_workers() {
  trap - TERM INT
  for worker_pid in $worker_pids; do kill "$worker_pid" 2>/dev/null || true; done
  wait || true
  exit 0
}
trap stop_workers TERM INT
run_job '_cron_notification_campaign_dispatch' 1 &
worker_pids="$worker_pids $!"
run_job '_cron_tournament_qualification_dispatch' 1 &
worker_pids="$worker_pids $!"
run_job '_cron_tournament_reminders' 5 &
worker_pids="$worker_pids $!"
run_job '_cron_saved_challenges' 5 &
worker_pids="$worker_pids $!"
run_job '_cron_community_dispatch' 2 &
worker_pids="$worker_pids $!"
run_job '_cron_community_online_detector' 20 &
worker_pids="$worker_pids $!"
run_job '_cron_notification_cleanup' 300 &
worker_pids="$worker_pids $!"
wait
