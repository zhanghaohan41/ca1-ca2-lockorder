# CA2 学生任务书 ｜ 自动化与交付

> 权重 **60%** ｜ 团队 2–3 人
> **本考核不安排当堂演示、不安排个人面试**：所有材料 push 到组仓库，教师课后按本文件的清单核对。
> 截止时间以课程通知为准。

## 1. 你要完成的操作（按顺序做）

| # | 操作 | 做完的标志 |
|---|---|---|
| 1 | 把应用拆成三个服务：auth / order / gateway，各自构建、各自部署 | 三份可独立构建的产物 |
| 2 | 每个服务在 `contracts/` 下写机器可读契约（OpenAPI） | 三个 yaml 文件 |
| 3 | 用一条命令构建三个服务，版本号含提交哈希 | `npm ci && npm run build` 通过，manifest 里有 hash |
| 4 | 写 Jenkinsfile：检出 / 构建 / 测试 / 归档 / 部署 五个 stage | `main` 构建 5 列全绿 |
| 5 | 分支差异化：`develop` 只跑前 2 个 stage | `develop` 后 3 列灰色 `NOT_EXECUTED` |
| 6 | main 归档三份报告：JUnit、覆盖率、manifest | 构建页 `Build Artifacts` 能下载 |
| 7 | 造一次红构建，确认"红即阻断"：不归档、不部署 | 红构建的归档列灰色、`Build Artifacts` 为空 |
| 8 | 写发布脚本，部署到 target；再做单服务回滚并计时 | 回滚 ≤60 秒，另两个服务仍 200 |
| 9 | 写 CD 论证 800–1000 字，含一个反例 | `docs/CA2/cd-justification.md` |
| 10 | 写架构文档 | `docs/CA2/architecture.md` |

## 2. 要交的文件（目录固定）

```
docs/CA2/
├── architecture.md          # D1 三服务架构与调用链
├── cd-justification.md      # D6 CD 论证（800–1000 字，含反例）
└── screenshots/             # 截图，文件名必须与下表一致
    ├── 01-main-stages.png
    ├── 02-develop-stages.png
    ├── 03-artifacts.png
    ├── 04-red-build.png
    ├── 05-rollback-timer.png
    ├── 06-health.png
    ├── 07-contracts.png
    └── 08-docs.png
```

另外：`Jenkinsfile`、`scripts/deploy.sh`、`contracts/*.yaml`（三份）、`dist/*/manifest.json`。

## 3. 截图清单（每张必须能看清什么）

| 文件名 | 截什么 | 必须看清 |
|---|---|---|
| `01-main-stages.png` | `main` 最新构建的阶段视图 / Stage View | 5 列且全部为成功（绿） |
| `02-develop-stages.png` | `develop` 的阶段视图 | 前 2 列绿、后 3 列灰 `NOT_EXECUTED` |
| `03-artifacts.png` | 构建页 `Build Artifacts` | 三份报告：JUnit、覆盖率、manifest |
| `04-red-build.png` | 一次失败构建的阶段视图 + `Build Artifacts` 区 | 归档列灰色、制品区为空 |
| `05-rollback-timer.png` | 终端：`START`、`END`、`echo $((END-START))` 与结果 | 毫秒数 ≤ 60000 |
| `06-health.png` | `curl .../gateway/health` 输出 | `auth` 与 `order` 都是 `up` |
| `07-contracts.png` | `ls contracts/` 或三份 yaml 的文件头 | `auth.yaml`、`order.yaml`、`gateway.yaml` |
| `08-docs.png` | `ls docs/CA2` 的结果 | 两份 md + `screenshots/` 都在 |

## 4. 验收指标（教师按这张表核对）

| 指标 | 通过标准 | 怎么查 |
|---|---|---|
| 三服务拆分 | 三个服务各自构建、各自部署 | 仓库目录 + 构建日志 |
| 契约 | `contracts/` 下 3 份机器可读 yaml | `contracts/*.yaml` |
| 构建 | 一条命令构建三服务；版本含 hash | `dist/*/manifest.json` |
| main 阶段 | 5 个 stage 全绿 | `01-main-stages.png` + `wfapi/describe` |
| develop 阶段 | 前 2 执行、后 3 灰 | `02-develop-stages.png` |
| 制品 | 三份报告可从构建页下载 | `03-artifacts.png` + `api/json` 的 artifacts |
| 红即阻断 | 红构建时归档灰、制品为空 | `04-red-build.png` |
| 回滚 | 单服务回滚 ≤60 秒，另两个 200 | `05-rollback-timer.png` + `06-health.png` |
| 契约文件 | 3 份都在 | `07-contracts.png` |
| 文档 | 架构 + CD 论证 | `08-docs.png` |

## 5. 评分（4 个维度 × 25 分，折算 60%）

| 维度 | 拿高分要有什么 | 容易丢分 |
|---|---|---|
| A 构建与报告 | 一条命令构建三个服务；版本含哈希；两次构建一致；三份报告可下载 | 报告是手写截图；干净克隆构建不起来 |
| B 微服务与契约 | 三服务各自部署；每服务有机器可读契约；破坏性变更规则**写了且做到** | 契约只是文字；只是把一个进程改了个名 |
| C CI 与门禁 | 5 个 stage；main/develop 差异；红时归档灰、制品为空；≥2 次红→绿 | 失败后仍归档；无分支差异 |
| D 交付与回滚 | 脚本化发布；单服务回滚 ≤60 秒；另两个不停；记录实测耗时 | 回滚要重新构建；整站停服；没计时 |

> 说明：原 E 维（个人面试 20 分）取消，权重并入 A–D，四维各 25 分。

## 6. 三条硬规则

1. **产物说话**：报告必须工具生成、构建页可下载；本地终端截图不算制品证据。
2. **回滚不是重建**：切软链到上一版，≤60 秒；不是重新跑一次构建。
3. **红要真红**：红构建必须来自真实失败的测试，不能手动改状态或注释测试。
