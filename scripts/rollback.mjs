import fs from "node:fs";
import path from "node:path";
import {
  TARGET,
  ensureLayout,
  readState,
  writeState,
  stopService,
  startServiceAndWait,
  waitForHealth
} from "./lib/runtime.mjs";

async function main() {
  const name = process.argv[2];
  if (!["auth", "order", "gateway"].includes(name)) {
    throw new Error("usage: node scripts/rollback.mjs <auth|order|gateway>");
  }
  ensureLayout();
  const state = readState(name);
  if (!state.current) {
    throw new Error("no current release for " + name + " (run deploy first)");
  }
  if (!state.previous) {
    throw new Error("no previous release for " + name + " (need at least two deploys)");
  }

  const startedAt = Date.now();
  const from = state.current;
  const to = state.previous;

  await stopService(name);
  const { setCurrent } = await import("./lib/runtime.mjs");
  setCurrent(name, to);
  const health = await startServiceAndWait(name, to);
  const finishedAt = Date.now();

  state.current = to;
  state.previous = from;
  state.history = [...(state.history || []), { version: to, at: new Date().toISOString(), action: "rollback" }].slice(-20);
  writeState(name, state);

  const record = {
    service: name,
    from,
    to,
    startedAt: new Date(startedAt).toISOString(),
    finishedAt: new Date(finishedAt).toISOString(),
    durationMs: finishedAt - startedAt,
    health: health.status,
    pid: fs.existsSync(path.join(TARGET, "pids", name + ".pid"))
      ? Number(fs.readFileSync(path.join(TARGET, "pids", name + ".pid"), "utf8").trim())
      : null
  };
  fs.mkdirSync(path.join(TARGET, "rollbacks"), { recursive: true });
  fs.writeFileSync(path.join(TARGET, "rollbacks", name + "-" + finishedAt + ".json"), JSON.stringify(record, null, 2) + "\n");

  const gateway = await waitForHealth("gateway").catch(() => null);
  console.log("[rollback] service=" + name);
  console.log("[rollback] from=" + from + " -> to=" + to);
  console.log("[rollback] duration_ms=" + record.durationMs + " health=" + record.health);
  if (gateway) {
    console.log("[rollback] gateway health auth=" + gateway.services.auth + " order=" + gateway.services.order);
  }
}

main().catch((error) => {
  console.error("[rollback] FAILED: " + error.message);
  process.exit(1);
});
