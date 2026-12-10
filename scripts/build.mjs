import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

const SERVICE_DEFS = {
  auth: {
    displayName: "Auth Service",
    entry: "services/auth/src/server.js",
    port: 4101,
    sources: ["services/auth/src", "src/http.js", "src/token.js"]
  },
  order: {
    displayName: "Order Service",
    entry: "services/order/src/server.js",
    port: 4102,
    sources: ["services/order/src", "src/http.js", "src/token.js", "src/lock.js"]
  },
  gateway: {
    displayName: "Gateway Service",
    entry: "services/gateway/src/server.js",
    port: 4100,
    sources: ["services/gateway/src", "src/http.js"]
  }
};

function git(args) {
  try {
    return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "unknown";
  }
}

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function walk(dir, base = dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walk(full, base));
    } else {
      files.push(path.relative(base, full).split(path.sep).join("/"));
    }
  }
  return files.sort();
}

function copySource(relative, appDir) {
  const source = path.join(ROOT, relative);
  const target = path.join(appDir, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const stat = fs.statSync(source);
  if (stat.isDirectory()) {
    fs.cpSync(source, target, { recursive: true });
  } else {
    fs.copyFileSync(source, target);
  }
}

function parseArgs(argv) {
  let outDir = "dist";
  const services = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--out") {
      outDir = argv[++index];
    } else if (arg.startsWith("--")) {
      throw new Error("unknown option " + arg);
    } else {
      services.push(arg);
    }
  }
  return { outDir: path.isAbsolute(outDir) ? outDir : path.join(ROOT, outDir), services };
}

function buildService(name, outDir, context) {
  const def = SERVICE_DEFS[name];
  if (!def) {
    throw new Error("unknown service: " + name);
  }
  const serviceOut = path.join(outDir, name);
  fs.rmSync(serviceOut, { recursive: true, force: true });
  const appDir = path.join(serviceOut, "app");
  fs.mkdirSync(appDir, { recursive: true });

  for (const relative of def.sources) {
    copySource(relative, appDir);
  }

  const appPackage = {
    name: "@lockorder/" + name,
    version: pkg.version,
    private: true,
    type: "module",
    main: def.entry,
    description: def.displayName + " built by lockorder-platform"
  };
  fs.writeFileSync(path.join(appDir, "package.json"), JSON.stringify(appPackage, null, 2) + "\n");

  const files = walk(appDir).map((relative) => {
    const absolute = path.join(appDir, relative);
    const bytes = fs.readFileSync(absolute);
    return { path: relative, bytes: bytes.length, sha256: sha256(bytes) };
  });
  const contentHash = sha256(files.map((file) => file.path + ":" + file.sha256).join("\n"));

  const manifest = {
    schemaVersion: 1,
    service: name,
    displayName: def.displayName,
    packageVersion: pkg.version,
    version: pkg.version + "+" + context.commitShort,
    commit: context.commit,
    commitShort: context.commitShort,
    branch: context.branch,
    buildNumber: context.buildNumber,
    builtAt: context.builtAt,
    entry: def.entry,
    port: def.port,
    contentHash,
    files
  };
  fs.writeFileSync(path.join(serviceOut, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return manifest;
}

function main() {
  const { outDir, services } = parseArgs(process.argv.slice(2));
  const selected = services.length > 0 ? services : Object.keys(SERVICE_DEFS);
  const commit = git(["rev-parse", "HEAD"]);
  const commitShort = commit === "unknown" ? "nogit" : commit.slice(0, 8);
  const branch = process.env.GIT_BRANCH || git(["rev-parse", "--abbrev-ref", "HEAD"]);
  const context = {
    commit,
    commitShort,
    branch,
    buildNumber: process.env.BUILD_NUMBER || "local",
    builtAt: new Date().toISOString()
  };

  fs.mkdirSync(outDir, { recursive: true });
  const manifests = [];
  for (const name of selected) {
    manifests.push(buildService(name, outDir, context));
  }

  console.log("[build] " + branch + "@" + commitShort + " build=" + context.buildNumber + " out=" + path.relative(ROOT, outDir));
  for (const manifest of manifests) {
    console.log(
      "  " +
        manifest.service.padEnd(8) +
        manifest.version.padEnd(24) +
        String(manifest.files.length).padStart(3) +
        " files  contentHash=" +
        manifest.contentHash.slice(0, 16)
    );
  }
}

main();
