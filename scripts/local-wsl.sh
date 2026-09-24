#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"
COMPOSE=(docker compose --env-file .env.wsl -f docker/docker-compose.wsl.yml)

app_running() {
  local app="$1" pid
  [[ -f "logs/$app.pid" ]] || return 1
  read -r pid < "logs/$app.pid"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  # Windows paths may reach WSL with different casing; compare the directories.
  [[ "/proc/$pid/cwd" -ef "$PROJECT_DIR/$app" ]]
}

case "${1:-up}" in
  up)
    [[ -f .env.wsl ]] || cp .env.wsl.example .env.wsl
    if ! docker info >/dev/null 2>&1; then
      sudo service docker start
    fi
    for app in server client admin; do
      if [[ ! -d "$app/node_modules" ]]; then
        npm --prefix "$app" ci --no-audit --no-fund
      fi
    done
    # Vite's development overrides take priority over the archived .env files.
    server_key="$(sed -n 's/^NAKAMA_SERVER_KEY=//p' .env.wsl)"
    for app in client admin; do
      if [[ ! -f "$app/.env.development.local" ]]; then
        printf 'VITE_NAKAMA_KEY=%s\nVITE_USE_PROXY=true\nVITE_NAKAMA_SSL=false\nVITE_TELEGRAM_BOT_ID=\nVITE_TELEGRAM_BOT_USERNAME=\n' "$server_key" > "$app/.env.development.local"
      fi
    done
    npm run server:build
    "${COMPOSE[@]}" up -d --wait postgres redis
    table_count="$("${COMPOSE[@]}" exec -T postgres psql -U postgres -d nakama -Atc "SELECT count(*) FROM pg_tables WHERE schemaname='public'")"
    if [[ "$table_count" == 0 ]]; then
      dump_file="${BK_LOCAL_DB_BACKUP:-$PROJECT_DIR/../database/beneficial-knowledge-postgres-prod/nakama.dump}"
      [[ -f "$dump_file" ]] || { echo "Database backup missing: $dump_file" >&2; exit 1; }
      echo 'Restoring the bundled backup into the new WSL database...'
      "${COMPOSE[@]}" exec -T postgres pg_restore -U postgres -d nakama --no-owner --no-privileges --single-transaction < "$dump_file"
    fi
    "${COMPOSE[@]}" exec -T postgres psql -U postgres -d nakama -v ON_ERROR_STOP=1 < scripts/local-wsl.sql
    "${COMPOSE[@]}" run --rm --build app-migrations
    # Nakama loads its JavaScript bundle at startup, so load the build above.
    "${COMPOSE[@]}" up -d --wait --force-recreate --no-deps nakama
    "${COMPOSE[@]}" up -d --wait
    mkdir -p logs
    for app in client admin; do
      if ! app_running "$app"; then
        (
          cd "$app"
          CHOKIDAR_USEPOLLING=true CHOKIDAR_INTERVAL=1000 nohup setsid npm run dev -- --host 127.0.0.1 --strictPort > "../logs/$app.log" 2>&1 < /dev/null &
          echo "$!" > "../logs/$app.pid"
        )
      fi
    done
    for port in 5200 3001; do
      ready=false
      for attempt in {1..30}; do
        if curl -fsS "http://127.0.0.1:$port/" >/dev/null 2>&1; then ready=true; break; fi
        sleep 1
      done
      "$ready" || { echo "Port $port did not become ready; see logs/." >&2; exit 1; }
    done
    echo 'Player: http://localhost:5200 | Admin: http://localhost:3001 | Nakama console: http://localhost:7351'
    ;;
  down)
    for app in client admin; do
      if app_running "$app"; then
        read -r pid < "logs/$app.pid"
        kill -- "-$pid"
      fi
    done
    "${COMPOSE[@]}" down
    ;;
  status)
    "${COMPOSE[@]}" ps
    for app in client admin; do
      if app_running "$app"; then echo "$app: running"; else echo "$app: stopped"; fi
    done
    ;;
  *)
    echo "Usage: bash scripts/local-wsl.sh [up|down|status]" >&2
    exit 1
    ;;
esac
