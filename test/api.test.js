import test, { before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createAuthServer } from "../services/auth/src/server.js";
import { createOrderService } from "../services/order/src/server.js";
import { createGatewayServer } from "../services/gateway/src/server.js";
import { LockManager } from "../src/lock.js";
import { signToken } from "../src/token.js";

const SECRET = "test-secret-api";

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}

async function request(base, path, { method = "GET", token, body, headers = {} } = {}) {
  const requestHeaders = { accept: "application/json", ...headers };
  if (token) requestHeaders.authorization = "Bearer " + token;
  let payload;
  if (body !== undefined) {
    requestHeaders["content-type"] = "application/json";
    payload = typeof body === "string" ? body : JSON.stringify(body);
  }
  const response = await fetch(base + path, { method, headers: requestHeaders, body: payload });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, headers: response.headers, body: json, text };
}

let stack;

before(async () => {
  const locks = new LockManager();
  const auth = createAuthServer({ secret: SECRET });
  const order = createOrderService({ secret: SECRET, locks, processingDelayMs: 0 });
  const authBase = await listen(auth);
  const orderBase = await listen(order.server);
  const gatewayServer = createGatewayServer({ authUrl: authBase, orderUrl: orderBase });
  const gatewayBase = await listen(gatewayServer);
  stack = { auth, order: order.server, gateway: gatewayServer, locks, gatewayBase, authBase, orderBase };
});

after(async () => {
  for (const server of [stack.auth, stack.order, stack.gateway]) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

async function login(username = "demo", password = "demo123") {
  const response = await request(stack.gatewayBase, "/auth/login", {
    method: "POST",
    body: { username, password }
  });
  return response;
}

describe("接口四类路径", () => {
  test("200: login, create an order and read it back through the gateway", async () => {
    const loginResponse = await login();
    assert.equal(loginResponse.status, 200);
    assert.ok(loginResponse.body.token);

    const created = await request(stack.gatewayBase, "/orders", {
      method: "POST",
      token: loginResponse.body.token,
      body: { sku: "SKU-200", qty: 2 }
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.order.sku, "SKU-200");

    const read = await request(stack.gatewayBase, "/orders/" + created.body.order.id, {
      token: loginResponse.body.token
    });
    assert.equal(read.status, 200);
    assert.equal(read.body.order.qty, 2);
  });

  test("400: invalid credentials payload and invalid order payload", async () => {
    const missingPassword = await request(stack.gatewayBase, "/auth/login", {
      method: "POST",
      body: { username: "demo" }
    });
    assert.equal(missingPassword.status, 400);

    const loginResponse = await login();
    const badQty = await request(stack.gatewayBase, "/orders", {
      method: "POST",
      token: loginResponse.body.token,
      body: { sku: "SKU-400", qty: 0 }
    });
    assert.equal(badQty.status, 400);

    const badSku = await request(stack.gatewayBase, "/orders", {
      method: "POST",
      token: loginResponse.body.token,
      body: { sku: "x", qty: 1 }
    });
    assert.equal(badSku.status, 400);

    const malformed = await request(stack.gatewayBase, "/orders", {
      method: "POST",
      token: loginResponse.body.token,
      body: "{not-json",
      headers: { "content-type": "application/json" }
    });
    assert.equal(malformed.status, 400);
  });

  test("401: missing, malformed and expired tokens are rejected", async () => {
    const missing = await request(stack.gatewayBase, "/orders");
    assert.equal(missing.status, 401);

    const malformed = await request(stack.gatewayBase, "/orders", { token: "not-a-token" });
    assert.equal(malformed.status, 401);

    const expired = signToken(
      { sub: "demo", roles: ["buyer"] },
      { secret: SECRET, now: Math.floor(Date.now() / 1000) - 7200, ttlSeconds: 60 }
    );
    const expiredResponse = await request(stack.gatewayBase, "/orders", { token: expired });
    assert.equal(expiredResponse.status, 401);
  });

  test("423: a SKU that is already locked returns Retry-After", async () => {
    const loginResponse = await login();
    stack.locks.acquire("order:SKU-423", "another-user", 5000);
    try {
      const response = await request(stack.gatewayBase, "/orders", {
        method: "POST",
        token: loginResponse.body.token,
        body: { sku: "SKU-423", qty: 1 }
      });
      assert.equal(response.status, 423);
      assert.equal(response.headers.get("retry-after"), "1");
      assert.equal(response.body.error, "RESOURCE_LOCKED");
    } finally {
      stack.locks.release("order:SKU-423", "another-user");
    }
  });

  test("health endpoint reports both upstream services as up", async () => {
    const response = await request(stack.gatewayBase, "/gateway/health");
    assert.equal(response.status, 200);
    assert.equal(response.body.services.auth, "up");
    assert.equal(response.body.services.order, "up");
  });
});
