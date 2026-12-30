#!/bin/sh
# Fail if openapi.json or src/lib/api-types.ts is out of date with the backend.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
cd "$here"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
sh scripts/gen-openapi.sh "$tmp/openapi.json" "$tmp/api-types.ts" >"$tmp/log" 2>&1 || { cat "$tmp/log"; echo "check:openapi: generation failed"; exit 1; }
status=0
cmp -s openapi.json "$tmp/openapi.json" || { echo "check:openapi: openapi.json is stale"; status=1; }
if ! diff -u src/lib/api-types.ts "$tmp/api-types.ts"; then
  echo "check:openapi: src/lib/api-types.ts is stale"; status=1
fi
if [ $status -ne 0 ]; then echo "Run: npm run gen:openapi"; exit 1; fi
echo "check:openapi: openapi.json and api types are up to date"
