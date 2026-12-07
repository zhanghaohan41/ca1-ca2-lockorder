import { once } from "node:events";
import { createAuthServer } from "../services/auth/src/server.js";
import { createOrderService } from "../services/order/src/server.js";
import { createGatewayServer } from "../services/gateway/src/server.js";

const SECRET = "demo-secret";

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
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
}

const auth = createAuthServer({ secret: SECRET });
const order = createOrderService({ secret: SECRET, processingDelayMs: 120 });
const authBase = await listen(auth);
const orderBase = await listen(order.server);
const gateway = createGatewayServer({ authUrl: authBase, orderUrl: orderBase });
const base = await listen(gateway);

function line(status, label, detail) {
  console.log("[" + String(status).padEnd(3) + "] " + label.padEnd(44) + detail);
}

const login = await request(base, "/auth/login", { method: "POST", body: { username: "demo", password: "demo123" } });
line(login.status, "POST /auth/login (valid)", "token=" + String(login.body.token).slice(0, 18) + "...");

const badLogin = await request(base, "/auth/login", { method: "POST", body: { username: "demo" } });
line(badLogin.status, "POST /auth/login (missing password)", JSON.stringify(badLogin.body));

const noToken = await request(base, "/orders");
line(noToken.status, "GET /orders (no token)", JSON.stringify(noToken.body));

const badOrder = await request(base, "/orders", { method: "POST", token: login.body.token, body: { sku: "SKU-1", qty: 0 } });
line(badOrder.status, "POST /orders (qty=0)", JSON.stringify(badOrder.body));

const created = await request(base, "/orders", { method: "POST", token: login.body.token, body: { sku: "SKU-200", qty: 2 } });
line(created.status, "POST /orders (valid)", "order=" + created.body.order.id);

order.locks.acquire("order:SKU-423", "another-order", 5000);
const locked = await request(base, "/orders", { method: "POST", token: login.body.token, body: { sku: "SKU-423", qty: 1 } });
line(locked.status, "POST /orders (sku locked)", "Retry-After=" + locked.headers.get("retry-after") + " error=" + locked.body.error);
order.locks.release("order:SKU-423", "another-order");

const read = await request(base, "/orders/" + created.body.order.id, { token: login.body.token });
line(read.status, "GET /orders/:id (owner)", "sku=" + read.body.order.sku);

const health = await request(base, "/gateway/health");
line(health.status, "GET /gateway/health", "auth=" + health.body.services.auth + " order=" + health.body.services.order);

const demo = await request(base, "/auth/login", { method: "POST", body: { username: "demo", password: "demo123" } });
const ops = await request(base, "/auth/login", { method: "POST", body: { username: "ops", password: "ops123" } });
const race = await Promise.all([
  request(base, "/orders", { method: "POST", token: demo.body.token, body: { sku: "SKU-RACE", qty: 1 } }),
  request(base, "/orders", { method: "POST", token: ops.body.token, body: { sku: "SKU-RACE", qty: 1 } })
]);
console.log("");
console.log("E2E journey 3 (concurrent same SKU): statuses=" + race.map((item) => item.status).join(",") + " (201=winner, 423=loser)");

for (const server of [auth, order.server, gateway]) {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
