#!/usr/bin/env bash
set -euo pipefail
export OLLAMA_HOST=127.0.0.1:11434
export OLLAMA_MODELS="$HOME/.local/share/ollama/models"
export OLLAMA_KEEP_ALIVE=10m
export OLLAMA_NUM_PARALLEL=1
export OLLAMA_MAX_LOADED_MODELS=1
mkdir -p "$OLLAMA_MODELS"
exec "$HOME/.local/opt/ollama/bin/ollama" serve
