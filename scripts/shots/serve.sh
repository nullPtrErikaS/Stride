#!/usr/bin/env bash
# usage: serve.sh <repo dir>   starts seeded backend :8780 and web :3780
set -e
R=$1
pkill -f "port 8780" 2>/dev/null || true; pkill -f "next start -p 3780" 2>/dev/null || true; pkill -f next-server 2>/dev/null || true
rm -f /tmp/stride-run/shots.db
export PYTHONPATH=/tmp/stride-deps/py:$R/backend
(cd $R/backend && STRIDE_DATABASE_URL=sqlite:////tmp/stride-run/shots.db python3 scripts/seed_demo.py >/tmp/stride-run/seed.log 2>&1)
STRIDE_SECRET_KEY=$(python3 -c "import secrets;print(secrets.token_hex(32))") STRIDE_DATABASE_URL=sqlite:////tmp/stride-run/shots.db STRIDE_CORS_ORIGINS=http://localhost:3780 STRIDE_TOKEN_MINUTES=600 nohup python3 -m uvicorn stride_api.main:app --port 8780 --log-level warning >/tmp/stride-run/api.log 2>&1 &
cd $R/web && NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_API_URL=http://localhost:8780 npx next build >/tmp/stride-run/build.log 2>&1
NEXT_TELEMETRY_DISABLED=1 nohup npx next start -p 3780 >/tmp/stride-run/web.log 2>&1 &
for i in $(seq 1 30); do curl -s --noproxy localhost -o /dev/null http://localhost:3780/ && break; sleep 1; done
echo served
