#!/bin/sh
# Starts one part of self-hosted Day One Partner: setup, api, worker or web.
# Any other command runs as given (for example `sh`).
set -eu

SECRETS_FILE="${SECRETS_FILE:-/var/lib/dop/secrets.env}"

# Secrets left empty in .env are generated once and kept in a volume, so a
# first start needs no editing. Values set in .env always win.
generate_secrets() {
  if [ -s "$SECRETS_FILE" ]; then
    return 0
  fi
  umask 077
  node -e '
    const { randomBytes } = require("node:crypto");
    const make = (bytes) => randomBytes(bytes).toString("base64");
    const lines = [
      ["BETTER_AUTH_SECRET", make(48)],
      ["TOKEN_ENCRYPTION_KEY", make(32)],
      ["PROXY_SECRET", make(36)],
    ].map(([name, value]) => `: "\${${name}:=${value}}"`);
    process.stdout.write(lines.join("\n") + "\n");
  ' >"$SECRETS_FILE.tmp"
  mv "$SECRETS_FILE.tmp" "$SECRETS_FILE"
  echo "dop: generated secrets in $SECRETS_FILE (back this volume up)"
}

load_secrets() {
  if [ -s "$SECRETS_FILE" ]; then
    # shellcheck disable=SC1090
    . "$SECRETS_FILE"
  fi
  export BETTER_AUTH_SECRET TOKEN_ENCRYPTION_KEY PROXY_SECRET
}

role="${1:-api}"
case "$role" in
  setup)
    generate_secrets
    echo "dop: applying database migrations"
    exec node /app/packages/db/src/migrate-cli.ts
    ;;
  api)
    load_secrets
    exec node /app/apps/api/src/index.ts
    ;;
  worker)
    load_secrets
    exec node /app/apps/worker/src/index.ts
    ;;
  web)
    load_secrets
    cd /app/apps/web
    exec node node_modules/next/dist/bin/next start \
      --hostname 0.0.0.0 --port "${PORT:-3000}"
    ;;
  *)
    exec "$@"
    ;;
esac
