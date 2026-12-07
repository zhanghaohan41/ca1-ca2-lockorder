import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = path.join(ROOT, "build", "verify");
fs.rmSync(base, { recursive: true, force: true });

function build(out) {
  execFileSync(process.execPath, [path.join(ROOT, "scripts", "build.mjs"), "--out", out], {
    cwd: ROOT,
    stdio: "ignore",
    env: { ...process.env, BUILD_NUMBER: "verify" }
  });
  const manifests = {};
  for (const service of ["auth", "order", "gateway"]) {
    manifests[service] = JSON.parse(fs.readFileSync(path.join(out, service, "manifest.json"), "utf8"));
  }
  return manifests;
}

const first = build(path.join(base, "a"));
const second = build(path.join(base, "b"));
let ok = true;

console.log("[verify-build] comparing two clean builds of the same commit");
for (const service of ["auth", "order", "gateway"]) {
  const a = first[service];
  const b = second[service];
  const sameHash = a.contentHash === b.contentHash;
  const sameVersion = a.version === b.version;
  const sameFiles = JSON.stringify(a.files) === JSON.stringify(b.files);
  const pass = sameHash && sameVersion && sameFiles;
  ok = ok && pass;
  console.log(
    "  " +
      service.padEnd(8) +
      a.version.padEnd(24) +
      "hash=" +
      (sameHash ? "same " : "DIFF ") +
      "files=" +
      (sameFiles ? "same " : "DIFF ") +
      (pass ? "PASS" : "FAIL")
  );
}

if (!ok) {
  console.error("[verify-build] FAILED: builds are not reproducible");
  process.exit(1);
}
console.log("[verify-build] PASS: contentHash and file digests match across two builds");
