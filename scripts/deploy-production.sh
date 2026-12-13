#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

ENV_OUTPUT_FILE=".env.production.ready"
DOMAIN=""
PREPARE_ONLY="false"

usage() {
  cat <<'EOF'
Usage: scripts/deploy-production.sh [--domain <domain>] [--prepare-only]

Options:
  --domain, -d      Domain to write into prepared env (e.g. quizupuz.chat)
  --prepare-only    Prepare env + security check only, skip build/deploy
  --help, -h        Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain|-d)
      if [[ $# -lt 2 ]]; then
        echo "Missing value for $1" >&2
        usage
        exit 1
      fi
      DOMAIN="$2"
      shift 2
      ;;
    --prepare-only)
      PREPARE_ONLY="true"
      shift
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage
      exit 1
      ;;
  esac
done

prepare_args=(scripts/prepare-production-env.mjs --output "$ENV_OUTPUT_FILE")
if [[ -n "$DOMAIN" ]]; then
  prepare_args+=(--domain "$DOMAIN")
fi

echo "Preparing production environment file..."
node "${prepare_args[@]}"

echo "Running production env security check..."
node scripts/check-env-security.mjs --env-file "$ENV_OUTPUT_FILE"

if [[ "$PREPARE_ONLY" == "true" ]]; then
  echo "PrepareOnly mode enabled. Skipping build and docker deployment."
  echo "Env file generated: $ENV_OUTPUT_FILE"
  exit 0
fi

echo "Building Nakama runtime bundle..."
BUILD_REVISION="$(node server/scripts/runtime-release-id.cjs)"
export BUILD_REVISION
npm run server:build

read_env_value() {
  local key="$1"
  local file="$2"
  local line
  line="$(grep -E "^${key}=" "$file" | head -n 1 || true)"
  if [[ -z "$line" ]]; then
    echo ""
    return
  fi
  echo "${line#*=}" | tr -d '\r'
}

tunnel_enabled="$(read_env_value "CLOUDFLARE_TUNNEL_ENABLED" "$ENV_OUTPUT_FILE" | tr '[:upper:]' '[:lower:]')"
tunnel_token="$(read_env_value "CLOUDFLARE_TUNNEL_TOKEN" "$ENV_OUTPUT_FILE")"
export NAKAMA_HTTP_KEY="$(read_env_value "NAKAMA_HTTP_KEY" "$ENV_OUTPUT_FILE")"
export NAKAMA_API_PORT="$(read_env_value "NAKAMA_API_PORT" "$ENV_OUTPUT_FILE")"
NAKAMA_API_PORT="${NAKAMA_API_PORT:-7350}"
export VITE_USE_PROXY="$(read_env_value "VITE_USE_PROXY" "$ENV_OUTPUT_FILE")"
export CLIENT_WEB_PORT="$(read_env_value "CLIENT_WEB_PORT" "$ENV_OUTPUT_FILE")"
export ADMIN_WEB_PORT="$(read_env_value "ADMIN_WEB_PORT" "$ENV_OUTPUT_FILE")"
node scripts/verify-runtime-config.mjs server/production.yml
export RUNTIME_BUNDLE_PATH="../server/releases/$BUILD_REVISION/build"
export RUNTIME_CONFIG_PATH="../server/releases/$BUILD_REVISION/production.yml"
export VITE_APP_VERSION="$BUILD_REVISION"

compose_args=(--env-file "$ENV_OUTPUT_FILE" -f docker/docker-compose.prod.yml)
if [[ "$tunnel_enabled" == "true" ]]; then
  if [[ -z "$tunnel_token" ]]; then
    echo "CLOUDFLARE_TUNNEL_ENABLED=true but CLOUDFLARE_TUNNEL_TOKEN is empty." >&2
    exit 1
  fi
  echo "Cloudflare named tunnel profile enabled."
  compose_args+=(--profile tunnel)
fi
compose_base=("${compose_args[@]}")

if [[ -n "$(docker compose "${compose_base[@]}" ps -q nakama)" ]]; then
  node scripts/verify-runtime-release.mjs idle
fi

release_dir="server/releases/$BUILD_REVISION"
release_bundle="$release_dir/build"
release_config="$release_dir/production.yml"
if [[ -d "$release_dir" ]]; then
  cmp --silent server/build/index.js "$release_bundle/index.js" || { echo "Existing release ID has different bundle contents" >&2; exit 1; }
  cmp --silent server/production.yml "$release_config" || { echo "Existing release ID has different runtime config" >&2; exit 1; }
else
  mkdir -p server/releases
  staging_dir="$(mktemp -d server/releases/.staging.XXXXXX)"
  mkdir -p "$staging_dir/build"
  cp -a server/build/. "$staging_dir/build/"
  cp server/production.yml "$staging_dir/production.yml"
  mv "$staging_dir" "$release_dir"
fi

echo "Starting database and applying release migrations..."
docker compose "${compose_base[@]}" up -d postgres redis
docker compose "${compose_base[@]}" run --rm nakama-db-migrate
docker compose "${compose_base[@]}" build app-migrations
docker compose "${compose_base[@]}" run --rm --no-deps app-migrations

echo "Replacing Nakama with release $BUILD_REVISION..."
docker compose "${compose_base[@]}" up -d --no-deps --force-recreate nakama
docker compose "${compose_base[@]}" exec -T nakama cat /nakama/data/production.yml \
  | node scripts/verify-runtime-config.mjs -
node scripts/verify-runtime-release.mjs release "$BUILD_REVISION"

echo "Starting web apps and independent workers..."
docker compose "${compose_base[@]}" up -d --build --no-deps client admin tournament-cron notification-cron ai-generation-cron progression-cron fair-play-cron prometheus
echo "Starting and verifying season maintenance worker..."
docker compose "${compose_base[@]}" up -d --no-deps --wait --wait-timeout 60 season-cron
if [[ "$tunnel_enabled" == "true" ]]; then
  docker compose "${compose_base[@]}" up -d --no-deps cloudflared
fi
node scripts/verify-runtime-release.mjs release "$BUILD_REVISION"
node scripts/verify-runtime-release.mjs web

echo "Production deployment finished successfully."
echo "Env file used: $ENV_OUTPUT_FILE"
