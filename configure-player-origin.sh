#!/bin/sh
set -eu
origin=${PLAYER_PUBLIC_ORIGIN:?Set the new installation public player origin}
# Require an HTTP(S) authority with no path, credentials, query or fragment.
# The allowed characters also keep the substitution safe for sed and JavaScript.
if [ "$origin" != "$(printf '%s' "$origin" | LC_ALL=C tr -cd 'A-Za-z0-9.:/[]-')" ] ||
   ! printf '%s\n' "$origin" | grep -Eq '^https?://([A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?|\[[0-9A-Fa-f:]+\])(:[0-9]+)?$'; then
  echo 'Invalid player origin: use http(s)://host[:port] without a path' >&2
  exit 1
fi
for file in /usr/share/nginx/html/assets/*.js; do
  if grep -q '__PORTABLE_PLAYER_ORIGIN__' "$file"; then
    sed "s|__PORTABLE_PLAYER_ORIGIN__|$origin|g" "$file" > "$file.tmp"
    chmod 644 "$file.tmp"
    mv "$file.tmp" "$file"
  fi
done
