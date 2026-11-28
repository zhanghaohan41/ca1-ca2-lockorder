import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createAuthServer } from "../services/auth/src/server.js";
import { createOrderService } from "../services/order/src/server.js";
import { createGatewayServer } from "../services/gateway/src/server.js";

const SECRET = "test-secret-e2e";

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}

async function request(base, path, { method = "GET", token, body } = {}) {
  const headers = { accept: "application/json" };
  if (token) headers.authorization = "Bearer " + token;
  let payload;
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(base + path, { method, headers, body: payload });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function startStack({ processingDelayMs = 0 } = {}) {
  const auth = createAuthServer({ secret: SECRET });
  const order = createOrderService({ secret: SECRET, processingDelayMs });
  const authBase = await listen(auth);
  const orderBase = await listen(order.server);
  const gateway = createGatewayServer({ authUrl: authBase, orderUrl: orderBase });
  const gatewayBase = await listen(gateway);
  return {
    gatewayBase,
    async close() {
      for (const server of [auth, order.server, gateway]) {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
    }
  };
}

async function login(base, username, password) {
  return request(base, "/auth/login", { method: "POST", body: { username, password } });
}

describe("E2E 三条用户旅程", () => {
  test("旅程 1：登录 → 下单 → 查询订单", async () => {
    const stack = await startStack();
    try {
      const session = await login(stack.gatewayBase, "demo", "demo123");
      assert.equal(session.status, 200);
      const order = await request(stack.gatewayBase, "/orders", {
        method: "POST",
        token: session.body.token,
        body: { sku: "E2E-001", qty: 3 }
      });
      assert.equal(order.status, 201);
      const read = await request(stack.gatewayBase, "/orders/" + order.body.order.id, {
        token: session.body.token
      });
      assert.equal(read.status, 200);
      assert.equal(read.body.order.status, "created");
    } finally {
      await stack.close();
    }
  });

  test("旅程 2：未登录被拒 → 登录 → 参数错误被拒 → 修正后成功", async () => {
    const stack = await startStack();
    try {
      const anonymous = await request(stack.gatewayBase, "/orders", {
        method: "POST",
        body: { sku: "E2E-002", qty: 1 }
      });
      assert.equal(anonymous.status, 401);

      const session = await login(stack.gatewayBase, "ops", "ops123");
      assert.equal(session.status, 200);
      const invalid = await request(stack.gatewayBase, "/orders", {
        method: "POST",
        token: session.body.token,
        body: { sku: "E2E-002", qty: 100 }
      });
      assert.equal(invalid.status, 400);

      const accepted = await request(stack.gatewayBase, "/orders", {
        method: "POST",
        token: session.body.token,
        body: { sku: "E2E-002", qty: 1 }
      });
      assert.equal(accepted.status, 201);
    } finally {
      await stack.close();
    }
  });

  test("旅程 3：并发抢购 → 一方 423 → 稍后重试成功", async () => {
    const stack = await startStack({ processingDelayMs: 150 });
    try {
      const demo = await login(stack.gatewayBase, "demo", "demo123");
      const ops = await login(stack.gatewayBase, "ops", "ops123");

      const results = await Promise.all([
        request(stack.gatewayBase, "/orders", {
          method: "POST",
          token: demo.body.token,
          body: { sku: "E2E-003", qty: 1 }
        }),
        request(stack.gatewayBase, "/orders", {
          method: "POST",
          token: ops.body.token,
          body: { sku: "E2E-003", qty: 1 }
        })
      ]);
      const statuses = results.map((result) => result.status).sort((a, b) => a - b);
      assert.deepEqual(statuses, [201, 423]);
      const locked = results.find((result) => result.status === 423);
      assert.equal(locked.body.error, "RESOURCE_LOCKED");

      await new Promise((resolve) => setTimeout(resolve, 250));
      const retry = await request(stack.gatewayBase, "/orders", {
        method: "POST",
        token: results[0].status === 423 ? demo.body.token : ops.body.token,
        body: { sku: "E2E-003", qty: 1 }
      });
      assert.equal(retry.status, 201);
    } finally {
      await stack.close();
    }
  });
});
