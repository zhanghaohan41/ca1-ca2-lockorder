# CA1 PR 评审记录

评审规则：评论必须指向具体文件与行；作者必须用后续 commit 回应；只有 `LGTM` 不算闭环。

## PR #1 · per-SKU TTL lock and order API

- 作者：李然　评审：陈明
- 分支：`feature/order-lock` → `develop`
- 合并 commit：`ae02227f`
- 评审页面数据：`PR-001.json`（含真实 git diff）

| # | 文件:行 | 评论 | 后续修复 |
|---|---|---|---|
| 1 | `src/lock.js:38` | key 只校验 trim，返回值仍是原串，带空格的 key 会锁两份；应返回 trimmed 并补测试 | `7afc4367` |
| 2 | `services/order/src/server.js:81` | 423 缺 `Retry-After`，客户端无法退避 | `078f6f4e` |

## PR #2 · HMAC token auth with API/E2E coverage

- 作者：王珂　评审：李然
- 分支：`feature/token-auth` → `develop`
- 合并 commit：`36ef2714`
- 评审页面数据：`PR-002.json`（含真实 git diff）

| # | 文件:行 | 评论 | 后续修复 |
|---|---|---|---|
| 1 | `src/token.js:39` | 签名比较用 `!==` 有计时侧信道，且未拒绝过期 token | `cbe677df` |
| 2 | `test/api.test.js:128` | 401 缺过期 token 用例 | `cbe677df` |

两条 PR 都有“评论 → 修复 commit → 合并”的完整链路，不是只有 LGTM。
