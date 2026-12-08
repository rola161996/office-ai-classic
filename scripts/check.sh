#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== backend: compile =="
( cd backend && .venv/bin/python -m compileall -q app )
echo "== backend: pytest =="
( cd backend && .venv/bin/python -m pytest -q )
echo "== frontend: typecheck =="
( cd frontend && npm run typecheck )
echo "== frontend: build =="
( cd frontend && npm run build )
echo "CHECK OK"
