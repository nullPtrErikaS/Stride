#!/bin/sh
# Start the Stride API for a hosted demo (used by render.yaml; works anywhere with sh).
#
# Env:
#   STRIDE_SECRET_KEY    required (the host generates it; never commit it)
#   STRIDE_DATABASE_URL  default sqlite:///./stride.db
#   STRIDE_SEED_DEMO     1 = demo mode: add the fake demo users when the database has none, and
#                        sign tokens with a per-boot key so tokens from before a wipe stop working
#                        (default 0)
#   PORT                 port to listen on (default 8000; Render sets it)
#
# On hosts without a persistent disk the SQLite file is wiped on every restart, so the demo is
# seeded fresh each boot and anything visitors add is lost. That is fine for a demo, not for real use.
set -eu
cd "$(dirname "$0")/.."
export STRIDE_DATABASE_URL="${STRIDE_DATABASE_URL:-sqlite:///./stride.db}"

if [ "${STRIDE_SEED_DEMO:-0}" = "1" ]; then
  # A wiped database reuses user ids, so a token from before the wipe could name someone else.
  # Mix a fresh random value into the signing key on each boot: old tokens stop working and
  # people just log in again.
  : "${STRIDE_SECRET_KEY:?STRIDE_SECRET_KEY is not set}"
  STRIDE_SECRET_KEY="${STRIDE_SECRET_KEY}$(python3 -c 'import secrets; print(secrets.token_hex(16))')"
  export STRIDE_SECRET_KEY
  # Exit 1 means the demo users are already there (e.g. a restart that kept the disk): keep them.
  status=0
  python3 scripts/seed_demo.py || status=$?
  if [ "$status" -ne 0 ] && [ "$status" -ne 1 ]; then
    echo "start: seeding the demo failed (exit $status)" >&2
    exit "$status"
  fi
fi

exec python3 -m uvicorn stride_api.main:app --host 0.0.0.0 --port "${PORT:-8000}" --proxy-headers --forwarded-allow-ips='*'
