#!/bin/sh
# Regenerate openapi.json from the FastAPI app, then the TypeScript types from it.
# Usage: sh scripts/gen-openapi.sh [json-out] [types-out]
#   defaults: openapi.json and src/lib/api-types.ts (relative to web/)
# Backend Python deps: STRIDE_PY_DEPS (default /tmp/stride-deps/py) is put on PYTHONPATH.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
backend=$(cd "$here/../backend" && pwd)
json_out=${1:-openapi.json}
types_out=${2:-src/lib/api-types.ts}
deps=${STRIDE_PY_DEPS:-/tmp/stride-deps/py}
export PYTHONPATH="$deps:$backend${PYTHONPATH:+:$PYTHONPATH}"
cd "$here"
python3 -c "import json; from stride_api.main import create_app; from stride_api.config import Settings; print(json.dumps(create_app(Settings(secret_key='x'*40, database_url='sqlite://')).openapi(), indent=1, sort_keys=True))" > "$json_out"
npx --no-install openapi-typescript "$json_out" -o "$types_out"
