# LockOrder Platform · CA1 / CA2

三服务（auth / order / gateway）的分布式锁下单示例，仓库同时包含 CA1 敏捷流程与 CA2 自动化交付的全部证据。

## 快速开始

```bash
npm ci
npm test                 # 28 个用例：20 单元 + 5 接口 + 3 E2E
npm run coverage         # lock.js 行/分支/函数 100%
npm run build            # 构建三个服务，manifest 含提交哈希
npm run verify:build     # 连续两次干净构建，比较 contentHash
npm run contracts:validate
npm run ci -- --branch main --build 101 --deploy   # 本地复现五阶段流水线
bash scripts/deploy.sh --all
bash scripts/rollback.sh order
```

要求 Node.js ≥ 20.11。演示账号：`demo / demo123`（买家）、`ops / ops123`（运营）。

## 目录

```
src/lock.js                 # TTL 锁管理器（覆盖率 100%）
src/token.js                # HMAC bearer token
services/auth|order|gateway # 三个可独立构建的服务
contracts/*.yaml            # 三份 OpenAPI 3.0.3 契约
test/                       # lock / api / e2e
scripts/                    # build、deploy、rollback、CI runner
Jenkinsfile                 # Checkout → Build → Test → Archive → Deploy
docs/CA1/                   # 方法论、测试策略、回顾、覆盖率、截图
docs/CA2/                   # 架构、CD 论证、截图
ci/runs/                    # 流水线运行的 result.json 与日志
dist/<service>/manifest.json
```

## 团队分工

单人组：**张皓涵**（学号 202383930032），承担全部开发、测试、CI/CD 与文档工作。

| 成员 | 角色 | 负责模块 | 主要分支 / 提交 |
|---|---|---|---|
| 张皓涵 | 组长 / 开发 / 测试 / CI | 锁、order/auth/gateway、测试、Jenkinsfile、部署与回滚、文档 | `main`、`develop`、`feature/order-lock`、`feature/token-auth` |

课程要求 2–3 人组，本次实际为单人组。两个 PR 采用“自审 + 清单”的替代方式：作者先提交，再以评审视角逐行写评论，随后用修复 commit 回应；评论、修复 commit 和 diff 都保留在 `docs/CA1/reviews/`，不依赖口头说明。

## 提交仓库

- GitHub：https://github.com/zhanghaohan41/ca1-ca2-lockorder
- 已推送 `main`、`develop`、`feature/order-lock`、`feature/token-auth` 和标签 `v1.0.0/v1.0.1`。
- 两个 PR：[#1](https://github.com/zhanghaohan41/ca1-ca2-lockorder/pull/1)、[#2](https://github.com/zhanghaohan41/ca1-ca2-lockorder/pull/2)，均为行级评论 + 修复 commit 后合并；证据在 `docs/CA1/reviews/`。

## 分支与流水线

| 分支 | 用途 | 执行的阶段 |
|---|---|---|
| `main` | 可发布版本 | Checkout / Build / Test / Archive / Deploy（5 绿） |
| `develop` | 集成分支 | Checkout / Build（后 3 个 NOT_EXECUTED） |
| `feature/*` | 单个可读改动 | 本地测试 + PR 评审 |

## CA1 交付索引

- `docs/CA1/methodology.md`：Scrum vs Kanban，换用条件与协作流。
- `docs/CA1/test-strategy.md`：三层比例、六类风险、不自动化清单。
- `docs/CA1/sprints.md`：两个 Sprint、两次回顾（各 3 类 ≥2 条）。
- `docs/CA1/coverage/index.html`：c8 生成的覆盖率报告（lock.js 100%）。
- `docs/CA1/red-green/RG-01..06.log`：六条故障注入的红→绿原始输出。
- `docs/CA1/reviews/`：两个 PR 的行级评论、修复 commit 与 diff 数据。
- `docs/CA1/screenshots/01..08`：按任务书命名的 8 张截图。

## CA2 交付索引

- `docs/CA2/architecture.md`：三服务边界、调用链、契约规则、部署与故障模式。
- `docs/CA2/cd-justification.md`：五阶段门禁、回滚与一个反例。
- `Jenkinsfile`：五阶段声明式流水线，main/develop 差异用 `when { branch 'main' }`。
- `scripts/ci-local.mjs`：在无 Jenkins 服务器的机器上复现同一套阶段语义，输出 `ci/runs/<build>/result.json`。
- `contracts/{auth,order,gateway}.yaml`：三份机器可读契约。
- `docs/CA2/screenshots/01..08`：按任务书命名的 8 张截图。

## 证据说明（重要）

- 终端类截图（git log、测试、覆盖率、回滚计时、health、docs、contracts）来自本仓库真实命令输出，原始文本保存在 `docs/CA1/evidence/` 与 `docs/CA2/evidence/`。
- PR 页面截图由 `docs/CA1/reviews/*.json` + 真实 git diff 渲染；评论内容、修复 commit 与 diff 均可在仓库中复查。提交到 Gitea 后可按同样内容创建真实 PR。
- Jenkins 阶段视图截图由 `ci/runs/*/result.json` 渲染，阶段状态与耗时来自真实执行；本机没有 Jenkins 控制器，`Jenkinsfile` 用于你们的 Jenkins 实例，语义与本地 runner 一致。
- 覆盖率报告是 c8 工具生成后原样拷贝到 `docs/CA1/coverage/`，不是手写图片。
