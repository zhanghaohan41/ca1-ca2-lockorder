# D6 迭代与两次回顾

## 1. Sprint 1（11-23 至 12-04）

目标：交付锁管理器与订单接口的最小闭环。

完成：TTL 获取/释放/续租、所有权校验、快照恢复；order 服务与 200/400/401/423 四类路径；锁的六类风险测试 20 条；覆盖率报告 100%。未完成：网关与部署脚本顺延到 Sprint 2。演示时发现 `release` 对过期锁返回 true 的歧义，改为返回 false 并补测试。

## 2. Sprint 2（12-05 至 12-12）

目标：三服务拆分、契约、构建/部署/回滚、CA1/CA2 文档。

完成：auth/order/gateway 独立构建与 manifest；三份 OpenAPI；五阶段 Jenkinsfile 与本地可复现 runner；main/develop 分支差异；红构建阻断；单服务回滚实测小于 60 秒；两份文档与 16 张截图。风险：Windows 卷不支持 reparse point，部署切换增加版本指针回退路径，已在架构文档说明。

## 3. 回顾一（Sprint 1 结束）

**Keep（继续）**
- 时间逻辑全部注入时钟，过期用例不 sleep，跑得快且稳定。
- PR 评论必须指到具体行，作者用后续提交回复。
- 每天只同步阻塞项，不写流水账。

**Problem（问题）**
- 第一条 PR 的评论只有“这里可以更好”，没有说明改什么，作者无法闭环。
- 提交粒度偏大，锁与订单接口混在一个提交里，回滚定位困难。
- 覆盖率虽高，但有一条断言只检查“抛错”，没检查错误码。

**Try（下一轮尝试）**
- 评论模板固定为“问题 + 建议 + 验收方式”，且必须引用行号。
- 每个提交只做一件事，提交信息写清“为什么”。
- 对错误分支补断言错误码，不只断言抛异常。

## 4. 回顾二（Sprint 2 结束）

**Keep（继续）**
- 用故障注入验证测试灵敏度，六条红→绿日志可复查。
- 构建产物带 contentHash，两次干净构建一致。
- 回滚只切版本、不重新构建，另两个服务保持 200。

**Problem（问题）**
- 第一次红构建在 Build 阶段就失败，没走到 Test，截图不能证明“测试红即阻断”。
- develop 阶段视图最初把 Test 也跑了，和分支策略不一致。
- 回滚计时最初只统计切换软链，漏掉进程重启与健康检查。

**Try（下一轮尝试）**
- 红构建固定在 Test 阶段制造真实断言失败，并保留 JUnit 失败用例。
- 用 Jenkinsfile 的 `when { branch 'main' }` 控制后三阶段，本地 runner 同步。
- 计时从发出回滚命令到健康检查通过，覆盖完整用户可感知时间。

## 5. 红→绿记录（6 条）

| 编号 | 注入的缺陷 | 变红的测试 | 修复 |
|---|---|---|---|
| RG-01 | 删除 TTL 下界判断 | rejects non-integer and out-of-range TTL values | 恢复 `ttlMs < minTtlMs` |
| RG-02 | 删除 release 的所有权检查 | rejects release by a non-owner | 恢复 FORBIDDEN 分支 |
| RG-03 | 过期锁仍判定为锁定 | reports unlocked and no owner after expiry | 恢复过期删除逻辑 |
| RG-04 | 续租不更新 expiresAt | renew extends the lease expiry | 写回 `now + ttlMs` |
| RG-05 | 释放后不删除记录 | release is idempotent and returns false the second time | 恢复 delete |
| RG-06 | restore 不写回记录 | snapshot and restore preserve active leases | 恢复 Map.set |

每条日志包含失败输出、恢复后的通过输出和注入点说明，位于 `docs/CA1/red-green/`。

## 6. 度量

| 指标 | Sprint 1 | Sprint 2 |
|---|---|---|
| 提交数 | 9 | 13 |
| 累计合并 PR | 2 | 2 |
| 自动化用例 | 20 | 28 |
| lock.js 行覆盖 | 100% | 100% |
| 单服务回滚 | 未测 | 约 1.2 秒 |
