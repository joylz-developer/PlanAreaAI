#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
exec npx browser-sync start --server --files "**/*"
