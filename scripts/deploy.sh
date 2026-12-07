#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "$#" -eq 0 ]; then
  node scripts/deploy.mjs --all
else
  node scripts/deploy.mjs "$@"
fi

node -e '
const { probeAll } = await import("./scripts/lib/runtime.mjs");
const result = await probeAll();
for (const [name, value] of Object.entries(result)) {
  console.log("[health] " + name + " http=" + value.httpStatus + " status=" + (value.body ? value.body.status : "down"));
}
if (Object.values(result).some((value) => value.httpStatus !== 200)) process.exit(1);
'
