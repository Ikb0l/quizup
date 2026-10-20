#!/bin/sh
# Review evidence runs independently of gameplay and season/progression workers.
set -eu
: "${NAKAMA_HTTP_KEY:?A runtime service key is required}"
fair_play_host="${NAKAMA_HOST:-nakama}"
fair_play_port="${NAKAMA_PORT:-7350}"
fair_play_running=true
trap 'fair_play_running=false' TERM INT
while "$fair_play_running"; do
  if curl --fail --silent --connect-timeout 3 --max-time 8 \
    --request POST --url-query "http_key=${NAKAMA_HTTP_KEY}" \
    --header 'Content-Type: application/json' --data '""' \
    "http://${fair_play_host}:${fair_play_port}/v2/rpc/_cron_fair_play_scan" >/dev/null 2>&1; then
    date +%s > /tmp/fair-play-heartbeat
  else
    echo 'Fair-play evidence scan did not complete; retrying next cycle.' >&2
  fi
  sleep 5 &
  wait "$!" || true
done
