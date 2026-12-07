import http from "node:http";
import { pathToFileURL } from "node:url";
import { sendJson } from "../../../src/http.js";

async function probe(fetchImpl, baseUrl, path) {
  try {
    const response = await fetchImpl(baseUrl + path, { signal: AbortSignal.timeout(1500) });
    if (!response.ok) {
      return { status: "down", httpStatus: response.status };
    }
    const body = await response.json();
    return { status: body.status === "up" ? "up" : "down", httpStatus: response.status };
  } catch {
    return { status: "down", httpStatus: null };
  }
}

export function createGatewayServer({
  authUrl = process.env.AUTH_URL || "http://127.0.0.1:4101",
  orderUrl = process.env.ORDER_URL || "http://127.0.0.1:4102",
  fetchImpl = globalThis.fetch
} = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://gateway.local");

      if (req.method === "GET" && url.pathname === "/gateway/health") {
        const [auth, order] = await Promise.all([
          probe(fetchImpl, authUrl, "/health"),
          probe(fetchImpl, orderUrl, "/health")
        ]);
        const up = auth.status === "up" && order.status === "up";
        return sendJson(res, up ? 200 : 503, {
          status: up ? "ok" : "degraded",
          service: "gateway",
          version: process.env.SERVICE_VERSION || "dev",
          services: { auth: auth.status, order: order.status },
          upstream: { auth: auth.httpStatus, order: order.httpStatus },
          checkedAt: new Date().toISOString()
        });
      }

      let target = null;
      if (url.pathname === "/auth/login" || url.pathname === "/auth/verify") {
        target = authUrl;
      } else if (url.pathname === "/orders" || url.pathname.startsWith("/orders/")) {
        target = orderUrl;
      }
      if (!target) {
        return sendJson(res, 404, { error: "NOT_FOUND", message: "route not found" });
      }

      const chunks = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
      const headers = { accept: "application/json" };
      if (req.headers["content-type"]) {
        headers["content-type"] = req.headers["content-type"];
      }
      if (req.headers.authorization) {
        headers.authorization = req.headers.authorization;
      }
      if (req.headers["x-request-id"]) {
        headers["x-request-id"] = req.headers["x-request-id"];
      }

      try {
        const upstream = await fetchImpl(target + url.pathname + url.search, {
          method: req.method,
          headers,
          body,
          signal: AbortSignal.timeout(5000)
        });
        const text = await upstream.text();
        const responseHeaders = {
          "content-type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
          "cache-control": "no-store",
          "x-gateway": "lockorder-gateway"
        };
        if (upstream.headers.get("retry-after")) {
          responseHeaders["retry-after"] = upstream.headers.get("retry-after");
        }
        res.writeHead(upstream.status, responseHeaders);
        res.end(text);
      } catch {
        return sendJson(res, 502, {
          error: "UPSTREAM_UNAVAILABLE",
          message: "upstream service did not respond"
        });
      }
    } catch (error) {
      return sendJson(res, 500, { error: "INTERNAL_ERROR", message: error.message });
    }
  });
  return server;
}

export function startGatewayServer({ port = Number(process.env.PORT || 4100), ...options } = {}) {
  const server = createGatewayServer(options);
  server.listen(port, "127.0.0.1", () => {
    console.log("[gateway] listening on http://127.0.0.1:" + port);
  });
  return server;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  startGatewayServer();
}
