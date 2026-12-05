import fs from "node:fs";
import path from "node:path";
import {
  ROOT,
  TARGET,
  ensureLayout,
  releaseDir,
  readState,
  writeState,
  setCurrent,
  stopService,
  startServiceAndWait,
  waitForHealth
} from "./lib/runtime.mjs";

function parseArgs(argv) {
  const services = [];
  let all = false;
  for (const arg of argv) {
    if (arg === "--all") all = true;
    else if (arg.startsWith("--")) throw new Error("unknown option " + arg);
    else services.push(arg);
  }
  return { all, services: all ? ["auth", "order", "gateway"] : services.length ? services : ["auth", "order", "gateway"] };
}

function readManifest(name) {
  const file = path.join(ROOT, "dist", name, "manifest.json");
  if (!fs.existsSync(file)) {
    throw new Error("missing " + file + "; run npm run build first");
  }
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function installRelease(name) {
  const manifest = readManifest(name);
  const destination = releaseDir(name, manifest.version);
  if (fs.existsSync(destination)) {
    const existing = JSON.parse(fs.readFileSync(path.join(destination, "manifest.json"), "utf8"));
    if (existing.contentHash !== manifest.contentHash) {
      throw new Error("release " + destination + " exists with a different contentHash");
    }
  } else {
    fs.mkdirSync(destination, { recursive: true });
    fs.cpSync(path.join(ROOT, "dist", name), destination, { recursive: true });
  }
  return { manifest, destination };
}

async function deployOne(name) {
  const { manifest } = installRelease(name);
  const state = readState(name);
  const previous = state.current;
  const alreadyRunning = fs.existsSync(path.join(TARGET, "pids", name + ".pid"));

  if (alreadyRunning) {
    await stopService(name);
  }
  setCurrent(name, manifest.version);
  const health = await startServiceAndWait(name, manifest.version);

  state.previous = previous && previous !== manifest.version ? previous : state.previous;
  state.current = manifest.version;
  state.history = [...(state.history || []), { version: manifest.version, at: new Date().toISOString(), contentHash: manifest.contentHash }].slice(-20);
  writeState(name, state);
  console.log("[deploy] " + name.padEnd(8) + manifest.version.padEnd(24) + "health=" + health.status + " link=" + path.relative(ROOT, path.join(TARGET, "current", name)));
  return manifest;
}

async function main() {
  ensureLayout();
  const { services } = parseArgs(process.argv.slice(2));
  const ordered = ["auth", "order", "gateway"].filter((name) => services.includes(name));
  for (const name of ordered) {
    await deployOne(name);
  }
  if (ordered.includes("gateway")) {
    const health = await waitForHealth("gateway");
    console.log("[deploy] gateway health auth=" + health.services.auth + " order=" + health.services.order);
  }
  console.log("[deploy] done: " + ordered.join(", "));
}

main().catch((error) => {
  console.error("[deploy] FAILED: " + error.message);
  process.exit(1);
});
