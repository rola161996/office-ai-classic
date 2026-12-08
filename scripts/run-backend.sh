#!/usr/bin/env bash
set -euo pipefail
cd "$HOME/zavro-office/backend"
exec .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8787 --workers 1
