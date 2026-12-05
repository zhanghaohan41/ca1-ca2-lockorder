#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "$#" -ne 1 ]; then
  echo "usage: bash scripts/rollback.sh <auth|order|gateway>" >&2
  exit 2
fi

START=$(node -e 'process.stdout.write(String(Date.now()))')
node scripts/rollback.mjs "$1"
END=$(node -e 'process.stdout.write(String(Date.now()))')

echo "START=$START"
echo "END=$END"
echo "\$((END-START)) = $((END-START)) ms"
