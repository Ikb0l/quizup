#!/usr/bin/env bash
set -euo pipefail

DOMAIN="${1:-quizupuz.chat}"
APP_HOST="${APP_HOST:-app.${DOMAIN}}"
ADMIN_HOST="${ADMIN_HOST:-admin.${DOMAIN}}"
API_HOST="${API_HOST:-api.${DOMAIN}}"
CADDYFILE="${CADDYFILE:-/etc/caddy/Caddyfile}"

CLIENT_PORT="${CLIENT_PORT:-8080}"
ADMIN_PORT="${ADMIN_PORT:-3002}"
API_PORT="${API_PORT:-7350}"

if [[ "${EUID:-$(id -u)}" -eq 0 ]]; then
  SUDO=""
else
  SUDO="sudo"
fi

echo "Installing Caddy (if missing)..."
if ! command -v caddy >/dev/null 2>&1; then
  ${SUDO} apt-get update -y
  ${SUDO} apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | ${SUDO} gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | ${SUDO} tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  ${SUDO} apt-get update -y
  ${SUDO} apt-get install -y caddy
else
  echo "Caddy already installed."
fi

TEMP_CADDYFILE=""
BACKUP_CADDYFILE=""
cleanup() {
  if [[ -n "$TEMP_CADDYFILE" ]]; then
    ${SUDO} rm -f "$TEMP_CADDYFILE"
  fi
}
trap cleanup EXIT

echo "Preparing ${CADDYFILE} ..."
TEMP_CADDYFILE="$(mktemp)"
${SUDO} tee "$TEMP_CADDYFILE" >/dev/null <<EOF
{
  email admin@${DOMAIN}
}

${APP_HOST} {
  encode gzip zstd
  @immutableAssets path /assets/*
  header @immutableAssets Cache-Control "public, max-age=31536000, immutable"
  @revalidatedAssets not path /assets/*
  header @revalidatedAssets Cache-Control "no-cache"
  reverse_proxy 127.0.0.1:${CLIENT_PORT}
}

${ADMIN_HOST} {
  encode gzip zstd
  @immutableAssets path /assets/*
  header @immutableAssets Cache-Control "public, max-age=31536000, immutable"
  @revalidatedAssets not path /assets/*
  header @revalidatedAssets Cache-Control "no-cache"
  reverse_proxy 127.0.0.1:${ADMIN_PORT}
}

${API_HOST} {
  reverse_proxy 127.0.0.1:${API_PORT}
}
EOF

${SUDO} caddy fmt --overwrite "$TEMP_CADDYFILE"
${SUDO} caddy validate --config "$TEMP_CADDYFILE" --adapter caddyfile

if ${SUDO} test -f "$CADDYFILE"; then
  BACKUP_CADDYFILE="${CADDYFILE}.bak.$(date -u +%Y%m%dT%H%M%SZ)"
  ${SUDO} cp -a "$CADDYFILE" "$BACKUP_CADDYFILE"
fi

restore_previous_config() {
  if [[ -n "$BACKUP_CADDYFILE" && -f "$BACKUP_CADDYFILE" ]]; then
    ${SUDO} install -m 0644 "$BACKUP_CADDYFILE" "$CADDYFILE"
    ${SUDO} systemctl reload-or-restart caddy >/dev/null 2>&1 || true
  else
    ${SUDO} rm -f "$CADDYFILE"
  fi
}

${SUDO} install -m 0644 "$TEMP_CADDYFILE" "$CADDYFILE"
${SUDO} systemctl enable caddy
if ${SUDO} systemctl is-active --quiet caddy; then
  if ! ${SUDO} systemctl reload caddy; then
    echo "Caddy reload failed; restoring the previous configuration." >&2
    restore_previous_config
    exit 1
  fi
else
  if ! ${SUDO} systemctl start caddy; then
    echo "Caddy start failed; restoring the previous configuration." >&2
    restore_previous_config
    exit 1
  fi
fi

echo "Caddy is configured."
if [[ -n "$BACKUP_CADDYFILE" ]]; then
  echo "Previous config: ${BACKUP_CADDYFILE}"
fi
echo "Routes:"
echo "  https://${APP_HOST}   -> 127.0.0.1:${CLIENT_PORT}"
echo "  https://${ADMIN_HOST} -> 127.0.0.1:${ADMIN_PORT}"
echo "  https://${API_HOST}   -> 127.0.0.1:${API_PORT}"
