#!/bin/sh
set -eu

# Independent worker: provider latency must never delay tournament deadlines.
# The RPC honors the database feature flag; this worker does not enable AI.
RPC_BASE="http://${NAKAMA_HOST:-nakama}:${NAKAMA_PORT:-7350}/v2/rpc"
while true; do
  if ! curl -fsS --max-time 120 -X POST "${RPC_BASE}/_cron_ai_generation_jobs?http_key=${NAKAMA_HTTP_KEY:-local_http_key}" \
    -H "Content-Type: application/json" -d '""' >/dev/null; then
    echo 'Warning: AI generation maintenance failed'
  fi
  sleep 10
done
