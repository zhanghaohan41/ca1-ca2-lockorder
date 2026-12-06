import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOCK = path.join(ROOT, "src", "lock.js");
const OUT = path.join(ROOT, "docs", "CA1", "red-green");
const original = fs.readFileSync(LOCK, "utf8");

const cases = [
  {
    id: "RG-01",
    risk: "输入边界：TTL 下界被绕过",
    test: "rejects non-integer and out-of-range TTL values",
    mutate(source) {
      return source.replace(
        "if (!Number.isInteger(ttlMs) || ttlMs < minTtlMs || ttlMs > maxTtlMs) {",
        "if (!Number.isInteger(ttlMs) || ttlMs > maxTtlMs) {"
      );
    }
  },
  {
    id: "RG-02",
    risk: "授权：非持有者可以释放锁",
    test: "rejects release by a non-owner",
    mutate(source) {
      const marker = "    if (existing.owner !== normalizedOwner) {";
      const start = source.indexOf(marker);
      const end = source.indexOf("    this.#locks.delete(normalizedKey);", start);
      return source.slice(0, start) + source.slice(end);
    }
  },
  {
    id: "RG-03",
    risk: "时间：过期锁仍被判定为锁定",
    test: "reports unlocked and no owner after expiry",
    mutate(source) {
      return source.replace(
        "  isLocked(key) {\n    const normalizedKey = requireNonEmptyString(key, \"key\");\n    const existing = this.#locks.get(normalizedKey);\n    if (!existing) {\n      return false;\n    }\n    if (existing.expiresAt <= this.#now()) {",
        "  isLocked(key) {\n    const normalizedKey = requireNonEmptyString(key, \"key\");\n    const existing = this.#locks.get(normalizedKey);\n    if (!existing) {\n      return false;\n    }\n    if (existing.expiresAt < 0) {"
      );
    }
  },
  {
    id: "RG-04",
    risk: "时间：续租没有延长过期时间",
    test: "renew extends the lease expiry",
    mutate(source) {
      return source.replace("existing.expiresAt = now + ttlMs;", "existing.expiresAt = existing.expiresAt;");
    }
  },
  {
    id: "RG-05",
    risk: "状态机：释放后锁记录没有删除",
    test: "release is idempotent and returns false the second time",
    mutate(source) {
      return source.replace(
        "    this.#locks.delete(normalizedKey);\n    return true;\n  }\n\n  renew(",
        "    return true;\n  }\n\n  renew("
      );
    }
  },
  {
    id: "RG-06",
    risk: "恢复：restore 没有写回锁记录",
    test: "snapshot and restore preserve active leases",
    mutate(source) {
      return source.replace(
        "    for (const entry of normalized) {\n      this.#locks.set(entry.key, entry);\n    }",
        "    for (const entry of normalized) {\n      void entry;\n    }"
      );
    }
  }
];

function runTest(pattern) {
  const result = spawnSync(
    process.execPath,
    ["--test", "--test-name-pattern", pattern, "test/lock.test.js"],
    { cwd: ROOT, encoding: "utf8", env: { ...process.env, PATH: path.dirname(process.execPath) + path.delimiter + (process.env.PATH || "") } }
  );
  return { code: result.status, output: (result.stdout || "") + (result.stderr || "") };
}

fs.mkdirSync(OUT, { recursive: true });
let allPass = true;

for (const item of cases) {
  const mutated = item.mutate(original);
  if (mutated === original) {
    console.error("[red-green] " + item.id + " mutation did not apply");
    process.exit(1);
  }
  fs.writeFileSync(LOCK, mutated);
  const red = runTest(item.test);
  fs.writeFileSync(LOCK, original);
  const green = runTest(item.test);

  const redFailed = red.code !== 0 && /fail [1-9]/.test(red.output);
  const greenPassed = green.code === 0 && /fail 0/.test(green.output);
  const ok = redFailed && greenPassed;
  allPass = allPass && ok;

  const log = [
    "RED-GREEN EVIDENCE " + item.id,
    "risk      : " + item.risk,
    "test      : " + item.test,
    "method    : fault injection into src/lock.js, then restore the original file",
    "",
    "=== RED (mutated implementation) ===",
    red.output.trim(),
    "",
    "=== GREEN (original implementation restored) ===",
    green.output.trim(),
    "",
    "RESULT: " + (ok ? "RED -> GREEN verified" : "NOT VERIFIED")
  ].join("\n") + "\n";
  fs.writeFileSync(path.join(OUT, item.id + ".log"), log);
  console.log("[" + (ok ? "PASS" : "FAIL") + "] " + item.id + " " + item.risk + " -> " + path.relative(ROOT, path.join(OUT, item.id + ".log")));
}

fs.writeFileSync(LOCK, original);
if (!allPass) {
  console.error("[red-green] one or more cases did not go red then green");
  process.exit(1);
}
console.log("[red-green] 6/6 cases verified");
