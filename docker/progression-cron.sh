#!/bin/sh
# Independent from tournament/AI maintenance: a slow unrelated job cannot delay XP.
set -eu
: "${NAKAMA_HTTP_KEY:?A runtime service key is required}"
progression_host="${NAKAMA_HOST:-nakama}"
progression_port="${NAKAMA_PORT:-7350}"
progression_running=true
trap 'progression_running=false' TERM INT
while "$progression_running"; do
  if curl --fail --silent --connect-timeout 3 --max-time 8 \
    --request POST --url-query "http_key=${NAKAMA_HTTP_KEY}" \
    --header 'Content-Type: application/json' --data '""' \
    "http://${progression_host}:${progression_port}/v2/rpc/_cron_progression_reconcile" >/dev/null 2>&1; then
    date +%s > /tmp/progression-heartbeat
  else
    echo 'Progression maintenance did not complete; retrying next cycle.' >&2
  fi
  # Calls are sequential; a short pause drains result bursts without parallel
  # workers racing the same per-user source queue.
  sleep 1 &
  wait "$!" || true
done
