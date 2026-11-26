import http from "node:http";
import { pathToFileURL } from "node:url";
import { sendJson, readJson, bearer, sleep } from "../../../src/http.js";
import { verifyToken, tokenSecret } from "../../../src/token.js";
import { LockManager, LockError, LOCK_ERROR } from "../../../src/lock.js";

const SKU_PATTERN = /^[A-Z0-9-]{3,32}$/;

export function createOrderService({
  secret = tokenSecret(),
  locks = new LockManager(),
  processingDelayMs = 0,
  now = () => Date.now(),
  idFactory
} = {}) {
  const orders = new Map();
  let sequence = 0;
  const nextId = idFactory || (() => "ord-" + String(++sequence).padStart(4, "0"));

  function authenticate(req) {
    const token = bearer(req);
    if (!token) {
      return { error: { status: 401, body: { error: "MISSING_TOKEN", message: "Authorization: Bearer <token> is required" } } };
    }
    const payload = verifyToken(token, { secret, now: Math.floor(now() / 1000) });
    if (!payload) {
      return { error: { status: 401, body: { error: "INVALID_TOKEN", message: "token is invalid or expired" } } };
    }
    return { user: payload };
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://order.local");

      if (req.method === "GET" && url.pathname === "/health") {
        return sendJson(res, 200, {
          status: "up",
          service: "order",
          version: process.env.SERVICE_VERSION || "dev",
          activeLocks: locks.size()
        });
      }

      if (req.method === "POST" && url.pathname === "/orders") {
        const auth = authenticate(req);
        if (auth.error) {
          return sendJson(res, auth.error.status, auth.error.body);
        }

        let body;
        try {
          body = await readJson(req);
        } catch {
          return sendJson(res, 400, { error: "INVALID_REQUEST", message: "body must be valid JSON" });
        }

        const sku = typeof body.sku === "string" ? body.sku.trim() : "";
        const qty = body.qty;
        if (!SKU_PATTERN.test(sku) || !Number.isInteger(qty) || qty < 1 || qty > 99) {
          return sendJson(res, 400, {
            error: "VALIDATION_FAILED",
            message: "sku must match [A-Z0-9-]{3,32} and qty must be an integer between 1 and 99"
          });
        }

        const lockKey = "order:" + sku;
        try {
          locks.acquire(lockKey, auth.user.sub, 5000);
        } catch (error) {
          if (error instanceof LockError && error.code === LOCK_ERROR.LOCKED) {
            return sendJson(
              res,
              423,
              {
                error: "RESOURCE_LOCKED",
                message: "sku " + sku + " is being processed by another order",
                lockOwner: error.owner,
                expiresAt: error.expiresAt
              },
              { "retry-after": "1" }
            );
          }
          throw error;
        }

        try {
          const order = {
            id: nextId(),
            sku,
            qty,
            status: "created",
            owner: auth.user.sub,
            createdAt: new Date(now()).toISOString()
          };
          orders.set(order.id, order);
          if (processingDelayMs > 0) {
            await sleep(processingDelayMs);
          }
          return sendJson(res, 201, { order });
        } finally {
          locks.release(lockKey, auth.user.sub);
        }
      }

      if (req.method === "GET" && url.pathname === "/orders") {
        const auth = authenticate(req);
        if (auth.error) {
          return sendJson(res, auth.error.status, auth.error.body);
        }
        const mine = [...orders.values()].filter((order) => order.owner === auth.user.sub);
        return sendJson(res, 200, { orders: mine, count: mine.length });
      }

      const match = /^\/orders\/([^/]+)$/.exec(url.pathname);
      if (req.method === "GET" && match) {
        const auth = authenticate(req);
        if (auth.error) {
          return sendJson(res, auth.error.status, auth.error.body);
        }
        const id = decodeURIComponent(match[1]);
        const order = orders.get(id);
        if (!order) {
          return sendJson(res, 404, { error: "ORDER_NOT_FOUND", message: "order " + id + " was not found" });
        }
        if (order.owner !== auth.user.sub) {
          return sendJson(res, 403, { error: "FORBIDDEN", message: "order belongs to another user" });
        }
        return sendJson(res, 200, { order });
      }

      return sendJson(res, 404, { error: "NOT_FOUND", message: "route not found" });
    } catch (error) {
      return sendJson(res, 500, { error: "INTERNAL_ERROR", message: error.message });
    }
  });

  return { server, locks, orders };
}

export function startOrderServer({ port = Number(process.env.PORT || 4102), ...options } = {}) {
  const { server } = createOrderService(options);
  server.listen(port, "127.0.0.1", () => {
    console.log("[order] listening on http://127.0.0.1:" + port);
  });
  return server;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  startOrderServer();
}
