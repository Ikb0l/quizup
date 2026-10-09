#!/bin/sh
set -eu

NAKAMA_HOST="${NAKAMA_HOST:-nakama}"
NAKAMA_PORT="${NAKAMA_PORT:-7350}"
NAKAMA_HTTP_KEY="${NAKAMA_HTTP_KEY:-local_http_key}"
HEALTH_FILE="${TOURNAMENT_HEALTH_FILE:-/tmp/tournament-worker-success}"
if [ "${1:-}" = "--healthcheck" ]; then
  [ -r "$HEALTH_FILE" ] || exit 1
  last_success="$(cat "$HEALTH_FILE")"
  case "$last_success" in ''|*[!0-9]*) exit 1 ;; esac
  [ "$(( $(date +%s) - last_success ))" -lt 90 ]
  exit $?
fi
RPC_BASE="http://${NAKAMA_HOST}:${NAKAMA_PORT}/v2/rpc"

# Deadline maintenance gets its own bounded loop. These RPCs are idempotent and
# run again next cycle if Nakama is briefly unavailable.
call_maintenance_rpc() {
  rpc="$1"
  if ! curl -fsS --max-time 30 -X POST "${RPC_BASE}/${rpc}?http_key=${NAKAMA_HTTP_KEY}" \
    -H "Content-Type: application/json" -d '""' >/dev/null 2>&1; then
    echo "Warning: tournament maintenance RPC ${rpc} failed"
    return 1
  fi
}

while true; do
  cycle_ok=true
  call_maintenance_rpc "_cron_tournament_noshow_check" || cycle_ok=false
  call_maintenance_rpc "_cron_tournament_status_sync" || cycle_ok=false
  if [ "$cycle_ok" = true ]; then
    date +%s > "$HEALTH_FILE.tmp"
    mv "$HEALTH_FILE.tmp" "$HEALTH_FILE"
  fi
  sleep 10
done
