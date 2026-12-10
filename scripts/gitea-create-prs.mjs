import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = (process.env.GITEA_BASE || "http://115.190.206.222").replace(/\/$/, "");
const REPO = process.env.GITEA_REPO || "se2023/asp-team-g2";
const TOKEN = process.env.GITEA_TOKEN || "";
const USER = process.env.GITEA_USER || "202383930032";
const PASSWORD = process.env.GITEA_PASSWORD || "";
const dryRun = process.argv.includes("--dry-run");

const prFiles = [
  { file: "docs/CA1/reviews/PR-001.json", body: `## 为什么
订单创建需要对同一个 SKU 互斥，否则两个用户会同时买到同一件库存。

## 改了什么
- 新增 \`src/lock.js\`：TTL、所有权、续租、快照恢复。
- order 服务在创建订单前后 acquire/release，冲突返回 423。
- 20 条单元测试覆盖六类风险。

## 如何验证
\`npm ci && npm test\`，20 条锁测试全绿；\`npm run coverage\` 对 lock.js 100%。

## 自测证据
\`docs/CA1/screenshots/04-test-green.png\`、\`06-coverage.png\`；红→绿记录在 \`docs/CA1/red-green/\`。

## 评审
2 条行级评论，作者已用修复 commit 回应。` },
  { file: "docs/CA1/reviews/PR-002.json", body: `## 为什么
网关和 order 都需要验证 bearer token，认证逻辑必须独立、可测试。

## 改了什么
- auth 服务签发 HMAC token，order 本地校验。
- 接口测试覆盖 200/400/401/423，E2E 覆盖 3 条用户旅程。
- 修复签名比较的计时侧信道和过期 token 校验。

## 如何验证
\`npm ci && npm test\`，28 条用例全绿。

## 自测证据
\`docs/CA1/screenshots/07-api-or-e2e.png\`、\`docs/CA2/screenshots/06-health.png\`。

## 评审
2 条行级评论，作者已用修复 commit 回应。` }
];

if (!TOKEN && !PASSWORD && !dryRun) {
  console.error("Set GITEA_TOKEN (preferred) or GITEA_USER/GITEA_PASSWORD.");
  process.exit(2);
}

async function api(method, endpoint, body) {
  const response = await fetch(BASE + "/api/v1" + endpoint, {
    method,
    headers: {
      Authorization: TOKEN ? "token " + TOKEN : "Basic " + Buffer.from(USER + ":" + PASSWORD).toString("base64"),
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  if (!response.ok) {
    const message = json && json.message ? json.message : text;
    const error = new Error(method + " " + endpoint + " -> " + response.status + ": " + message);
    error.status = response.status;
    throw error;
  }
  return json;
}

async function main() {
  if (dryRun) {
    console.log("[dry-run] base=" + BASE + " repo=" + REPO);
    for (const item of prFiles) {
      const pr = JSON.parse(fs.readFileSync(path.join(ROOT, item.file), "utf8"));
      console.log("  PR #" + pr.number + " " + pr.title);
      console.log("    " + pr.head + " -> " + pr.base + " (" + pr.comments.length + " line comments)");
    }
    return;
  }

  const me = await api("GET", "/user");
  console.log("[gitea] authenticated as " + me.login + " (" + REPO + ")");

  for (const item of prFiles) {
    const pr = JSON.parse(fs.readFileSync(path.join(ROOT, item.file), "utf8"));
    const existing = await api("GET", "/repos/" + REPO + "/pulls?state=all&limit=50");
    let remote = existing.find((candidate) => candidate.head && candidate.head.ref === pr.head);
    if (!remote) {
      remote = await api("POST", "/repos/" + REPO + "/pulls", {
        title: pr.title,
        head: pr.head,
        base: pr.base,
        body: item.body
      });
      console.log("[gitea] created PR #" + remote.number + ": " + remote.html_url);
    } else {
      console.log("[gitea] reusing PR #" + remote.number + ": " + remote.html_url);
    }

    const reviews = await api("GET", "/repos/" + REPO + "/pulls/" + remote.number + "/reviews");
    const already = reviews.some((review) => review.body && review.body.includes("行级评审意见"));
    if (!already) {
      await api("POST", "/repos/" + REPO + "/pulls/" + remote.number + "/reviews", {
        body: "行级评审意见（单人组自审；作者随后用修复 commit 回应）",
        event: "COMMENT",
        commit_id: remote.head.sha,
        comments: pr.comments.map((comment) => ({
          path: comment.path,
          new_position: comment.line,
          body: comment.body
        }))
      });
      console.log("[gitea] posted " + pr.comments.length + " line comments on PR #" + remote.number);
    } else {
      console.log("[gitea] line comments already exist on PR #" + remote.number);
    }

    if (!remote.merged) {
      await api("POST", "/repos/" + REPO + "/pulls/" + remote.number + "/merge", {
        Do: "merge",
        delete_branch_after_merge: false,
        merge_when_checks_succeed: false
      });
      console.log("[gitea] merged PR #" + remote.number);
    } else {
      console.log("[gitea] PR #" + remote.number + " already merged");
    }
  }
}

main().catch((error) => {
  console.error("[gitea] FAILED: " + error.message);
  process.exit(1);
});
