#!/bin/sh
set -eu

NAKAMA_HOST="${NAKAMA_HOST:-nakama}"
NAKAMA_PORT="${NAKAMA_PORT:-7350}"
NAKAMA_HTTP_KEY="${NAKAMA_HTTP_KEY:-local_http_key}"
RPC_BASE="http://${NAKAMA_HOST}:${NAKAMA_PORT}/v2/rpc"

# Deadline maintenance gets its own bounded loop. These RPCs are idempotent and
# run again next cycle if Nakama is briefly unavailable.
call_maintenance_rpc() {
  rpc="$1"
  if ! curl -fsS --max-time 5 -X POST "${RPC_BASE}/${rpc}?http_key=${NAKAMA_HTTP_KEY}" \
    -H "Content-Type: application/json" -d '""' >/dev/null 2>&1; then
    echo "Warning: tournament maintenance RPC ${rpc} failed"
  fi
}

while true; do
  call_maintenance_rpc "_cron_tournament_noshow_check"
  call_maintenance_rpc "_cron_tournament_status_sync"
  sleep 10
done
