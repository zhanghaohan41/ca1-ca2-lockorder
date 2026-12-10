import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const service = process.argv[2];
if (!service) {
  console.error("usage: node scripts/rollback-timer.mjs <auth|order|gateway>");
  process.exit(2);
}

const START = Date.now();
console.log("START=" + START);
const result = spawnSync(process.execPath, [path.join(ROOT, "scripts", "rollback.mjs"), service], {
  cwd: ROOT,
  stdio: "inherit",
  env: { ...process.env, PATH: path.dirname(process.execPath) + path.delimiter + (process.env.PATH || "") }
});
const END = Date.now();
console.log("END=" + END);
console.log("$((END-START)) = " + (END - START) + " ms");
process.exit(result.status ?? 1);
