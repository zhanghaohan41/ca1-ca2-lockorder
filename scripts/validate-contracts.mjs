import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const expected = ["auth", "order", "gateway"];
let ok = true;

for (const service of expected) {
  const file = path.join(ROOT, "contracts", service + ".yaml");
  if (!fs.existsSync(file)) {
    console.error("[contracts] missing " + file);
    ok = false;
    continue;
  }
  let document;
  try {
    document = YAML.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    console.error("[contracts] " + service + ".yaml is not valid YAML: " + error.message);
    ok = false;
    continue;
  }
  const hasOpenapi = typeof document.openapi === "string" && document.openapi.startsWith("3.");
  const paths = document.paths && typeof document.paths === "object" ? Object.keys(document.paths) : [];
  const hasInfo = document.info && document.info.title && document.info.version;
  const methods = paths.reduce((count, key) => count + Object.keys(document.paths[key]).filter((method) => ["get", "post", "put", "delete", "patch"].includes(method)).length, 0);
  const pass = hasOpenapi && hasInfo && methods >= 1;
  ok = ok && pass;
  console.log(
    "  " +
      (service + ".yaml").padEnd(14) +
      "openapi=" +
      (hasOpenapi ? "yes" : "NO ") +
      " paths=" +
      String(paths.length).padStart(2) +
      " operations=" +
      String(methods).padStart(2) +
      " " +
      (pass ? "PASS" : "FAIL")
  );
}

if (!ok) {
  console.error("[contracts] validation failed");
  process.exit(1);
}
console.log("[contracts] PASS: 3 machine-readable OpenAPI documents");
