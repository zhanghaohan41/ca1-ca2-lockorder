# D1 三服务架构与调用链

## 1. 边界与职责

系统按“认证、订单、入口”拆成三个可独立构建、独立部署的服务，拆分依据是变更频率与故障域，而不是把同一个进程改名。

| 服务 | 端口 | 职责 | 不负责 |
|---|---|---|---|
| auth | 4101 | 校验用户名/密码，签发和验证 HMAC bearer token | 订单状态、库存 |
| order | 4102 | 订单创建/查询，按 SKU 持有 TTL 锁，423 冲突 | 令牌签发、公网路由 |
| gateway | 4100 | 唯一公网入口，代理 /auth 与 /orders，聚合健康检查 | 业务校验、持久化 |

token 的签名与校验放在 `src/token.js`，auth 与 order 共享同一份实现与 `AUTH_SECRET`；order 不回调 auth 做逐请求校验，减少一个同步依赖。锁管理器 `src/lock.js` 只被 order 使用，快照接口为后续把锁状态落到 Redis 预留。

## 2. 调用链

```
client
  │  POST /auth/login
  ▼
gateway :4100 ──proxy──▶ auth :4101 ──▶ signToken()
  │
  │  POST /orders  (Authorization: Bearer ...)
  ▼
gateway ──proxy──▶ order :4102
                    ├─ verifyToken()        401 on missing/invalid/expired
                    ├─ validate sku/qty     400 on schema violation
                    ├─ locks.acquire()      423 + Retry-After on contention
                    ├─ create order         201
                    └─ locks.release()      in finally

GET /gateway/health
  └─▶ probe auth /health + order /health in parallel
      both up ? 200 {"status":"ok","services":{"auth":"up","order":"up"}}
               : 503 {"status":"degraded", ...}
```

## 3. 契约与破坏性变更规则

`contracts/auth.yaml`、`order.yaml`、`gateway.yaml` 是 OpenAPI 3.0.3 文档，CI 用 `npm run contracts:validate` 解析并检查 paths/operations，而不是把契约当说明文字。

变更规则：

1. 新增可选字段、错误码枚举值属于兼容变更，补契约与测试后可进 minor。
2. 删除/重命名字段、收紧校验、改变状态码语义属于破坏性变更，必须新开 major 版本路径（如 `/v2/orders`），旧版本至少保留一个 Sprint，并在契约里标 `deprecated: true`。
3. gateway 的契约必须与下游响应一致；代理层不得私自改写状态码，423 必须透传 `Retry-After`。
4. 契约变更和实现变更在同一个 PR，评审人先看契约 diff 再看代码。

## 4. 构建与版本

`npm run build` 一条命令构建三个服务。每个服务输出到 `dist/<service>/`：

```
dist/order/
├── app/                      # 自包含源码 + package.json
│   ├── services/order/src/server.js
│   └── src/{lock,token,http}.js
└── manifest.json             # version/commit/branch/contentHash/files[]
```

版本号是 `<packageVersion>+<git short hash>`，manifest 记录完整 commit、构建号、每个文件的 SHA-256 与聚合 contentHash。构建脚本不写时间戳进产物，因此同一提交两次干净构建的 contentHash 一致；`npm run verify:build` 会实际构建两次并比较。构建号只出现在 manifest 元数据里，不参与版本排序。

## 5. 部署拓扑与回滚

```
target/
├── releases/<service>/<version>/     # 不可变发布目录，来自 dist
├── current/<service>                # 指向当前版本的软链（无 reparse point 的卷用 .version 指针）
├── state/<service>.json             # current / previous / history
├── logs/<service>.log
└── pids/<service>.pid
```

部署脚本先落新版本目录，再原子切换 current，最后重启单个服务并轮询 `/health`。回滚只做“current 指回 previous + 重启该服务”，不重新构建；另两个服务的进程和端口不动。当前开发机是 V: 卷，不支持 Windows junction，脚本会自动降级为 `current/<service>.version` 指针；在 Linux/NTFS 上仍走真实软链。

## 6. 故障模式

| 故障 | 表现 | 处理 |
|---|---|---|
| auth 挂 | 登录 502，gateway health 503，auth=down | 单独重启 auth，order 不受影响 |
| order 挂 | 下单 502，health 503，order=down | 单独回滚 order |
| 同一 SKU 并发 | 一方 201，一方 423 + Retry-After: 1 | 客户端退避后重试 |
| 锁过期 | 后来者获得锁，旧持有者 release 返回 false | 不阻塞，记录审计 |
| 构建红 | Test 失败，Archive/Deploy 灰，制品为空 | 阻断合并，不产出发布物 |

## 7. 安全与可观测性

token 使用 HMAC-SHA256 与 `timingSafeEqual` 比较，默认 1 小时过期；网关只透传 Authorization，不记录 token。日志按服务分文件，health 返回版本与活跃锁数量，便于回滚后确认版本。当前实现是课程规模的内存存储，生产化需要把订单与锁快照落到数据库/Redis，并增加请求 ID 贯穿三服务。
