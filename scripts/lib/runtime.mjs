import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const TARGET = path.join(ROOT, "target");
export const PORTS = { auth: 4101, order: 4102, gateway: 4100 };
export const ENTRIES = {
  auth: "app/services/auth/src/server.js",
  order: "app/services/order/src/server.js",
  gateway: "app/services/gateway/src/server.js"
};
export const HEALTH_PATHS = { auth: "/health", order: "/health", gateway: "/gateway/health" };
export const SECRET = process.env.AUTH_SECRET || "local-deploy-secret";

export function ensureLayout() {
  for (const dir of ["releases", "current", "previous", "logs", "pids", "state", "rollbacks"]) {
    fs.mkdirSync(path.join(TARGET, dir), { recursive: true });
  }
}

export function releaseDir(name, version) {
  return path.join(TARGET, "releases", name, version);
}

export function currentLink(name) {
  return path.join(TARGET, "current", name);
}

export function currentPointer(name) {
  return path.join(TARGET, "current", name + ".version");
}

/**
 * Resolve the active release directory. On filesystems that support symlinks
 * (Linux, Windows NTFS) this is target/current/<name>. On a network/VHD volume
 * that rejects reparse points, the release is recorded in a version pointer
 * and resolved here, so the rest of the deployment logic is identical.
 */
export function currentPath(name) {
  const link = currentLink(name);
  try {
    if (fs.lstatSync(link).isSymbolicLink()) return link;
  } catch {
    // fall through to pointer
  }
  try {
    const version = fs.readFileSync(currentPointer(name), "utf8").trim();
    if (version) return releaseDir(name, version);
  } catch {
    // fall through to state
  }
  const state = readState(name);
  return state.current ? releaseDir(name, state.current) : link;
}

export function stateFile(name) {
  return path.join(TARGET, "state", name + ".json");
}

export function readState(name) {
  try {
    return JSON.parse(fs.readFileSync(stateFile(name), "utf8"));
  } catch {
    return { current: null, previous: null, history: [] };
  }
}

export function writeState(name, state) {
  fs.mkdirSync(path.dirname(stateFile(name)), { recursive: true });
  fs.writeFileSync(stateFile(name), JSON.stringify(state, null, 2) + "\n");
}

function removeLink(link) {
  try {
    const stat = fs.lstatSync(link);
    if (stat.isSymbolicLink() || stat.isDirectory()) {
      fs.rmdirSync(link);
    } else {
      fs.unlinkSync(link);
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

export function setCurrent(name, version) {
  const link = currentLink(name);
  const target = releaseDir(name, version);
  if (!fs.existsSync(target)) {
    throw new Error("release does not exist: " + target);
  }
  fs.mkdirSync(path.dirname(link), { recursive: true });
  try {
    removeLink(link);
    fs.symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
    fs.rmSync(currentPointer(name), { force: true });
    return "symlink";
  } catch (error) {
    const recoverable = ["EPERM", "EACCES", "EISDIR", "ENOSYS", "ENOTSUP", "EINVAL", "UNKNOWN"].includes(error.code);
    if (!recoverable) throw error;
    removeLink(link);
    fs.writeFileSync(currentPointer(name), version + "\n");
    return "pointer";
  }
}

export function portOf(name) {
  return PORTS[name];
}

export function healthUrl(name) {
  return "http://127.0.0.1:" + portOf(name) + HEALTH_PATHS[name];
}

export async function waitForHealth(name, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(healthUrl(name), { signal: AbortSignal.timeout(1500) });
      const body = await response.json();
      if (response.ok && (body.status === "up" || body.status === "ok")) {
        return body;
      }
      lastError = new Error("status=" + response.status + " body=" + JSON.stringify(body));
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error("[health] " + name + " did not become ready: " + lastError.message);
}

export function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function waitForPortClosed(port, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const open = await new Promise((resolve) => {
      const socket = net.connect({ port, host: "127.0.0.1" });
      socket.setTimeout(500);
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("timeout", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("error", () => resolve(false));
    });
    if (!open) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("[deploy] port " + port + " is still open");
}

export function readPid(name) {
  try {
    return Number(fs.readFileSync(path.join(TARGET, "pids", name + ".pid"), "utf8").trim());
  } catch {
    return 0;
  }
}

export async function stopService(name) {
  const pid = readPid(name);
  if (pid > 0 && isPidAlive(pid)) {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      try {
        process.kill(-pid, "SIGTERM");
      } catch {
        try {
          process.kill(pid, "SIGTERM");
        } catch {
          // already gone
        }
      }
    }
  }
  fs.rmSync(path.join(TARGET, "pids", name + ".pid"), { force: true });
  await waitForPortClosed(portOf(name));
}

export function startService(name, version) {
  const entry = path.join(currentPath(name), ENTRIES[name]);
  if (!fs.existsSync(entry)) {
    throw new Error("entry not found: " + entry);
  }
  const logPath = path.join(TARGET, "logs", name + ".log");
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  const logFd = fs.openSync(logPath, "a");
  const env = {
    ...process.env,
    PORT: String(portOf(name)),
    AUTH_SECRET: SECRET,
    AUTH_URL: "http://127.0.0.1:" + PORTS.auth,
    ORDER_URL: "http://127.0.0.1:" + PORTS.order,
    SERVICE_VERSION: version
  };
  const child = spawn(process.execPath, [entry], {
    cwd: ROOT,
    detached: true,
    stdio: ["ignore", logFd, logFd],
    env
  });
  fs.writeFileSync(path.join(TARGET, "pids", name + ".pid"), String(child.pid) + "\n");
  child.unref();
  fs.closeSync(logFd);
  return child.pid;
}

export async function startServiceAndWait(name, version, timeoutMs = 20000) {
  startService(name, version);
  return waitForHealth(name, timeoutMs);
}

export async function restartService(name, version) {
  await stopService(name);
  setCurrent(name, version);
  return startServiceAndWait(name, version);
}

export async function probeAll() {
  const result = {};
  for (const name of ["auth", "order", "gateway"]) {
    try {
      const response = await fetch(healthUrl(name), { signal: AbortSignal.timeout(2000) });
      const body = await response.json();
      result[name] = { httpStatus: response.status, body };
    } catch (error) {
      result[name] = { httpStatus: null, error: error.message };
    }
  }
  return result;
}
