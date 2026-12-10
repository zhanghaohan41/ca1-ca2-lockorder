#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "$#" -eq 0 ]; then
  node scripts/deploy.mjs --all
else
  node scripts/deploy.mjs "$@"
fi

node scripts/health-check.mjs
