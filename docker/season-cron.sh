#!/bin/sh
# A bounded independent worker keeps season settlement and grants recoverable.
set -eu
: "${NAKAMA_HTTP_KEY:?A runtime service key is required}"
season_host="${NAKAMA_HOST:-nakama}"
season_port="${NAKAMA_PORT:-7350}"
season_running=true
trap 'season_running=false' TERM INT
while "$season_running"; do
  pids=''
  for stage in settlement championships delivery recurrence reminders; do
    curl --fail --silent --connect-timeout 3 --max-time 8 \
      --request POST --url-query "http_key=${NAKAMA_HTTP_KEY}" \
      --header 'Content-Type: application/json' --data "\"{\\\"stage\\\":\\\"${stage}\\\"}\"" \
      "http://${season_host}:${season_port}/v2/rpc/_cron_seasons_v2" >/dev/null 2>&1 &
    pids="$pids $!"
  done
  ok=true
  for pid in $pids; do wait "$pid" || ok=false; done
  if [ "$ok" = true ]; then
    date +%s > /tmp/season-heartbeat
  else
    echo 'Season maintenance did not complete; retrying next cycle.' >&2
  fi
  sleep 3 &
  wait "$!" || true
done
