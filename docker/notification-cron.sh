#!/bin/sh
set -eu

NAKAMA_HOST="${NAKAMA_HOST:-nakama}"
NAKAMA_PORT="${NAKAMA_PORT:-7350}"
NAKAMA_HTTP_KEY="${NAKAMA_HTTP_KEY:-local_http_key}"
RPC_BASE="http://${NAKAMA_HOST}:${NAKAMA_PORT}/v2/rpc"

call_rpc() {
  rpc="$1"
  for attempt in 1 2 3; do
    if curl -fsS --max-time 15 -X POST "${RPC_BASE}/${rpc}?http_key=${NAKAMA_HTTP_KEY}" \
      -H "Content-Type: application/json" -d '""' >/dev/null 2>&1; then
      return 0
    fi
    if [ "$attempt" -lt 3 ]; then sleep 5; fi
  done
  echo "Warning: notification RPC ${rpc} failed after 3 attempts"
}

tick=0
while true; do
  call_rpc "_cron_notification_campaign_dispatch"
  call_rpc "_cron_community_dispatch"
  if [ $((tick % 2)) -eq 0 ]; then call_rpc "_cron_community_online_detector"; fi
  if [ $((tick % 30)) -eq 0 ]; then
    call_rpc "_cron_tournament_reminders"
    call_rpc "_cron_notification_cleanup"
  fi
  tick=$((tick + 1))
  sleep 10
done
