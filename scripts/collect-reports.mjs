import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const reports = path.join(ROOT, "build", "reports");
fs.mkdirSync(reports, { recursive: true });

const junit = path.join(reports, "junit.xml");
if (!fs.existsSync(junit)) {
  console.error("[collect] missing build/reports/junit.xml; run npm run test:ci first");
  process.exit(1);
}

const coverageDir = path.join(ROOT, "build", "coverage");
if (!fs.existsSync(path.join(coverageDir, "index.html"))) {
  console.error("[collect] missing build/coverage/index.html; run npm run coverage first");
  process.exit(1);
}
fs.rmSync(path.join(coverageDir, "tmp"), { recursive: true, force: true });
fs.rmSync(path.join(reports, "coverage"), { recursive: true, force: true });
fs.cpSync(coverageDir, path.join(reports, "coverage"), { recursive: true });

for (const service of ["auth", "order", "gateway"]) {
  const manifest = path.join(ROOT, "dist", service, "manifest.json");
  if (!fs.existsSync(manifest)) {
    console.error("[collect] missing dist/" + service + "/manifest.json; run npm run build first");
    process.exit(1);
  }
  fs.copyFileSync(manifest, path.join(reports, "manifest-" + service + ".json"));
}

function walk(dir, base = dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full, base));
    else files.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return files.sort();
}

const artifacts = walk(reports).map((relative) => {
  const absolute = path.join(reports, relative);
  const bytes = fs.readFileSync(absolute);
  return {
    name: relative,
    bytes: bytes.length,
    sha256: crypto.createHash("sha256").update(bytes).digest("hex")
  };
});
const manifest = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  artifacts
};
fs.writeFileSync(path.join(reports, "artifact-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

console.log("[collect] archived " + artifacts.length + " report files");
for (const artifact of artifacts) {
  console.log("  " + artifact.name.padEnd(32) + String(artifact.bytes).padStart(8) + " bytes");
}
