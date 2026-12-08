import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NODE_DIR = path.dirname(process.execPath);

function parseArgs(argv) {
  const options = { branch: "main", ref: null, build: String(Date.now()).slice(-6), deploy: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--branch") options.branch = argv[++index];
    else if (arg === "--ref") options.ref = argv[++index];
    else if (arg === "--build") options.build = argv[++index];
    else if (arg === "--deploy") options.deploy = true;
    else throw new Error("unknown option " + arg);
  }
  return options;
}

function run(command, args, cwd, logFile, extraEnv = {}) {
  const startedAt = Date.now();
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: NODE_DIR + path.delimiter + (process.env.PATH || ""),
      ...extraEnv
    },
    maxBuffer: 32 * 1024 * 1024
  });
  const durationMs = Date.now() - startedAt;
  const output = (result.stdout || "") + (result.stderr || "");
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  fs.writeFileSync(logFile, "$ " + [command, ...args].join(" ") + "\n\n" + output);
  return { status: result.status === 0 ? "SUCCESS" : "FAILED", durationMs, output };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const runId = options.build;
  const runDir = path.join(ROOT, "ci", "runs", runId);
  fs.rmSync(runDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(runDir, "logs"), { recursive: true });
  const startedAt = new Date().toISOString();
  const stages = [];
  const artifacts = [];
  let health = null;

  const worktree = path.join(ROOT, ".ci-worktrees", "build-" + runId);
  fs.rmSync(worktree, { recursive: true, force: true });
  spawnSync("git", ["worktree", "prune"], { cwd: ROOT, stdio: "ignore" });

  const checkoutResult = run(
    "git",
    ["worktree", "add", "--detach", "--force", worktree, options.ref || options.branch],
    ROOT,
    path.join(runDir, "logs", "01-checkout.log")
  );
  let commit = "unknown";
  let shortCommit = "unknown";
  let commitSubject = "";
  if (checkoutResult.status === "SUCCESS") {
    const info = spawnSync("git", ["show", "-s", "--format=%H%n%h%n%an%n%s", "HEAD"], { cwd: worktree, encoding: "utf8" });
    const lines = info.stdout.trim().split("\n");
    commit = lines[0];
    shortCommit = lines[1];
    commitSubject = lines[3] || "";
  }
  stages.push({ name: "Checkout", status: checkoutResult.status, durationMs: checkoutResult.durationMs, log: "logs/01-checkout.log" });
  console.log("[" + checkoutResult.status + "] Checkout  " + checkoutResult.durationMs + "ms  " + options.branch + "@" + shortCommit);

  let failure = checkoutResult.status === "FAILED";

  if (checkoutResult.status === "SUCCESS") {
    const buildResult = run(
      process.execPath,
      ["scripts/build.mjs"],
      worktree,
      path.join(runDir, "logs", "02-build.log"),
      { BUILD_NUMBER: runId, GIT_BRANCH: options.branch }
    );
    stages.push({ name: "Build", status: buildResult.status, durationMs: buildResult.durationMs, log: "logs/02-build.log" });
    console.log("[" + buildResult.status + "] Build     " + buildResult.durationMs + "ms");
    if (buildResult.status === "FAILED") failure = true;

    const shouldTest = options.branch === "main" && !failure;
    if (shouldTest) {
      fs.mkdirSync(path.join(worktree, "build", "reports"), { recursive: true });
      fs.mkdirSync(path.join(worktree, "build", "coverage"), { recursive: true });

      const coverage = run(
        process.execPath,
        [
          path.join(ROOT, "node_modules", "c8", "bin", "c8.js"),
          "--include=src/lock.js",
          "--all",
          "--reporter=text",
          "--reporter=html",
          "--reporter=json-summary",
          "--report-dir=build/coverage",
          "--check-coverage",
          "--lines",
          "100",
          "node",
          "--test",
          "test/lock.test.js"
        ],
        worktree,
        path.join(runDir, "logs", "03-test-coverage.log")
      );

      const tests = run(
        process.execPath,
        [
          "--test",
          "--test-reporter=spec",
          "--test-reporter-destination=stdout",
          "--test-reporter=junit",
          "--test-reporter-destination=build/reports/junit.xml"
        ],
        worktree,
        path.join(runDir, "logs", "03-test.log")
      );

      const combinedStatus = coverage.status === "SUCCESS" && tests.status === "SUCCESS" ? "SUCCESS" : "FAILED";
      const combinedDuration = coverage.durationMs + tests.durationMs;
      fs.writeFileSync(
        path.join(runDir, "logs", "03-test.log"),
        fs.readFileSync(path.join(runDir, "logs", "03-test-coverage.log"), "utf8") + "\n\n" + fs.readFileSync(path.join(runDir, "logs", "03-test.log"), "utf8")
      );
      stages.push({ name: "Test", status: combinedStatus, durationMs: combinedDuration, log: "logs/03-test.log" });
      console.log("[" + combinedStatus + "] Test      " + combinedDuration + "ms");
      if (combinedStatus === "FAILED") failure = true;
    } else {
      stages.push({ name: "Test", status: "NOT_EXECUTED", durationMs: 0, log: null });
      console.log("[NOT_EXECUTED] Test");
    }

    const canArchive = options.branch === "main" && !failure;
    if (canArchive) {
      const collect = run(
        process.execPath,
        ["scripts/collect-reports.mjs"],
        worktree,
        path.join(runDir, "logs", "04-archive.log")
      );
      stages.push({ name: "Archive", status: collect.status, durationMs: collect.durationMs, log: "logs/04-archive.log" });
      console.log("[" + collect.status + "] Archive   " + collect.durationMs + "ms");
      if (collect.status === "SUCCESS") {
        const manifestPath = path.join(worktree, "build", "reports", "artifact-manifest.json");
        const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        fs.cpSync(path.join(worktree, "build", "reports"), path.join(runDir, "artifacts"), { recursive: true });
        for (const artifact of manifest.artifacts) {
          artifacts.push({ name: artifact.name, bytes: artifact.bytes, sha256: artifact.sha256, path: "artifacts/" + artifact.name });
        }
      } else {
        failure = true;
      }
    } else {
      stages.push({ name: "Archive", status: "NOT_EXECUTED", durationMs: 0, log: null });
      console.log("[NOT_EXECUTED] Archive");
    }

    const canDeploy = options.branch === "main" && !failure && options.deploy;
    if (canDeploy) {
      fs.rmSync(path.join(ROOT, "dist"), { recursive: true, force: true });
      fs.cpSync(path.join(worktree, "dist"), path.join(ROOT, "dist"), { recursive: true });
      const deploy = run(
        process.execPath,
        ["scripts/deploy.mjs", "--all"],
        ROOT,
        path.join(runDir, "logs", "05-deploy.log")
      );
      let deployStatus = deploy.status;
      if (deployStatus === "SUCCESS") {
        try {
          const response = await fetch("http://127.0.0.1:4100/gateway/health", { signal: AbortSignal.timeout(4000) });
          health = await response.json();
        } catch (error) {
          deployStatus = "FAILED";
          fs.appendFileSync(path.join(runDir, "logs", "05-deploy.log"), "\nhealth check failed: " + error.message + "\n");
        }
      }
      stages.push({ name: "Deploy", status: deployStatus, durationMs: deploy.durationMs, log: "logs/05-deploy.log" });
      console.log("[" + deployStatus + "] Deploy    " + deploy.durationMs + "ms");
      if (deployStatus === "FAILED") failure = true;
    } else {
      stages.push({ name: "Deploy", status: "NOT_EXECUTED", durationMs: 0, log: null });
      console.log("[NOT_EXECUTED] Deploy");
    }

    for (const service of ["auth", "order", "gateway"]) {
      fs.mkdirSync(path.join(runDir, "manifests"), { recursive: true });
      const manifestFile = path.join(worktree, "dist", service, "manifest.json");
      if (fs.existsSync(manifestFile)) {
        fs.copyFileSync(manifestFile, path.join(runDir, "manifests", service + ".json"));
      }
    }
  } else {
    for (const name of ["Build", "Test", "Archive", "Deploy"]) {
      stages.push({ name, status: "NOT_EXECUTED", durationMs: 0, log: null });
      console.log("[NOT_EXECUTED] " + name);
    }
    failure = true;
  }

  const finishedAt = new Date().toISOString();
  const result = {
    jobName: "lockorder-ca2",
    build: runId,
    branch: options.branch,
    ref: options.ref || options.branch,
    commit,
    shortCommit,
    commitSubject,
    status: failure ? "FAILURE" : "SUCCESS",
    startedAt,
    finishedAt,
    stages,
    artifacts,
    health
  };
  fs.writeFileSync(path.join(runDir, "result.json"), JSON.stringify(result, null, 2) + "\n");
  fs.writeFileSync(
    path.join(runDir, "summary.txt"),
    [
      "BUILD " + runId + "  " + options.branch + "  " + shortCommit + "  " + result.status,
      "",
      ...stages.map((stage) => stage.name.padEnd(10) + stage.status.padEnd(14) + stage.durationMs + "ms"),
      "",
      "artifacts: " + artifacts.length
    ].join("\n") + "\n"
  );

  spawnSync("git", ["worktree", "remove", "--force", worktree], { cwd: ROOT, stdio: "ignore" });
  fs.rmSync(worktree, { recursive: true, force: true });

  console.log("");
  console.log("Build #" + runId + " " + result.status + "  artifacts=" + artifacts.length + "  result=" + path.relative(ROOT, path.join(runDir, "result.json")));
  process.exit(failure ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
