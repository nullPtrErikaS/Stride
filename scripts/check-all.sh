#!/usr/bin/env bash
# Run every Stride check in order. Stops at the first failure and prints a summary.
#
# Usage (from anywhere):  bash scripts/check-all.sh
#
# Env:
#   PYTHON_DEPS  extra PYTHONPATH entry (or entries, colon-separated) holding the backend's Python
#                packages, for setups without a venv, e.g. PYTHON_DEPS=/tmp/stride-deps/py
#   PYTHON       Python interpreter to use (default: python3)
#
# Needs: Python with backend/requirements.txt plus pytest and pytest-cov; Node 22 with web/node_modules
# installed (npm ci). Each step's full output is shown as it runs and kept in a temp log folder.

set -uo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
PY=${PYTHON:-python3}
export NEXT_TELEMETRY_DISABLED=1
if [ -n "${PYTHON_DEPS:-}" ]; then
  export PYTHONPATH="$PYTHON_DEPS${PYTHONPATH:+:$PYTHONPATH}"
  export STRIDE_PY_DEPS="$PYTHON_DEPS"  # read by web/scripts/gen-openapi.sh
fi

logs=$(mktemp -d "${TMPDIR:-/tmp}/stride-checks.XXXXXX")
summary=()
step_no=0

# step NAME DIR PATTERN CMD...  - PATTERN picks the line(s) from the output shown in the summary.
step() {
  local name=$1 dir=$2 pattern=$3
  shift 3
  step_no=$((step_no + 1))
  local log="$logs/$step_no.log" start=$SECONDS
  printf '\n==> [%d] %s\n' "$step_no" "$name"
  (cd "$root/$dir" && "$@") 2>&1 | tee "$log"
  local status=${PIPESTATUS[0]}
  local secs=$((SECONDS - start))
  # Strip ANSI colours before picking the summary line.
  local detail
  detail=$(sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$log" | grep -E "$pattern" | tail -n 2 | sed 's/^[[:space:]]*//; s/[[:space:]|]*$//' | awk 'NR > 1 { printf "; " } { printf "%s", $0 }')
  if [ "$status" -eq 0 ]; then
    summary+=("PASS  $name (${secs}s)${detail:+  -  $detail}")
  else
    summary+=("FAIL  $name (${secs}s, exit $status)${detail:+  -  $detail}")
    finish 1
  fi
}

finish() {
  printf '\n==== Stride check summary ====\n'
  printf '%s\n' "${summary[@]}"
  if [ "$1" -eq 0 ]; then
    printf 'All %d checks passed. Logs: %s\n' "$step_no" "$logs"
  else
    printf 'Stopped at the first failure. Logs: %s\n' "$logs"
  fi
  exit "$1"
}

step "backend tests + coverage" backend '([0-9]+ (passed|failed)|Total coverage|FAIL Required)' \
  "$PY" -m pytest -q -p no:cacheprovider --cov=stride_api --cov-branch \
  --cov-report=term --cov-report=xml --cov-fail-under=75
step "backend e2e (real uvicorn, HTTP, WebSocket)" backend '(E2E OK|E2E FAILED)' \
  "$PY" scripts/e2e.py
step "web typecheck (tsc --noEmit)" web 'error TS' npx --no-install tsc --noEmit
step "web lint (eslint)" web '(problem|error)' npx --no-install eslint .
step "web unit tests + coverage (vitest)" web '(Tests  |All files|ERROR: Coverage)' \
  npx --no-install vitest run --coverage
step "web production build (next build)" web '(Compiled successfully|Failed to compile|Error:)' \
  npx --no-install next build
step "web OpenAPI types up to date" web 'check:openapi' sh scripts/check-openapi.sh

finish 0
