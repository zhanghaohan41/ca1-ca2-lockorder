import http from "node:http";
import { pathToFileURL } from "node:url";
import { sendJson, readJson, bearer } from "../../../src/http.js";
import { signToken, verifyToken, tokenSecret } from "../../../src/token.js";

export const USERS = Object.freeze({
  demo: { password: "demo123", name: "Demo Buyer", roles: ["buyer"] },
  ops: { password: "ops123", name: "Ops User", roles: ["ops"] }
});

export function createAuthServer({
  users = USERS,
  secret = tokenSecret(),
  ttlSeconds = 3600,
  now = () => Math.floor(Date.now() / 1000)
} = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://auth.local");

      if (req.method === "GET" && url.pathname === "/health") {
        return sendJson(res, 200, { status: "up", service: "auth", version: process.env.SERVICE_VERSION || "dev" });
      }

      if (req.method === "POST" && url.pathname === "/auth/login") {
        let body;
        try {
          body = await readJson(req);
        } catch {
          return sendJson(res, 400, { error: "INVALID_REQUEST", message: "body must be valid JSON" });
        }
        const username = typeof body.username === "string" ? body.username.trim() : "";
        const password = typeof body.password === "string" ? body.password : "";
        if (!username || !password) {
          return sendJson(res, 400, {
            error: "INVALID_REQUEST",
            message: "username and password are required"
          });
        }
        const user = users[username];
        if (!user || user.password !== password) {
          return sendJson(res, 401, {
            error: "INVALID_CREDENTIALS",
            message: "username or password is incorrect"
          });
        }
        const token = signToken(
          { sub: username, name: user.name, roles: user.roles },
          { secret, ttlSeconds, now: now() }
        );
        return sendJson(res, 200, {
          token,
          tokenType: "Bearer",
          expiresIn: ttlSeconds,
          user: { username, name: user.name, roles: user.roles }
        });
      }

      if (req.method === "GET" && url.pathname === "/auth/verify") {
        const token = bearer(req);
        if (!token) {
          return sendJson(res, 401, {
            error: "MISSING_TOKEN",
            message: "Authorization: Bearer <token> is required"
          });
        }
        const payload = verifyToken(token, { secret, now: now() });
        if (!payload) {
          return sendJson(res, 401, {
            error: "INVALID_TOKEN",
            message: "token is invalid or expired"
          });
        }
        return sendJson(res, 200, {
          valid: true,
          user: { username: payload.sub, name: payload.name, roles: payload.roles }
        });
      }

      return sendJson(res, 404, { error: "NOT_FOUND", message: "route not found" });
    } catch (error) {
      return sendJson(res, 500, { error: "INTERNAL_ERROR", message: error.message });
    }
  });
  return server;
}

export function startAuthServer({ port = Number(process.env.PORT || 4101), ...options } = {}) {
  const server = createAuthServer(options);
  server.listen(port, "127.0.0.1", () => {
    console.log("[auth] listening on http://127.0.0.1:" + port);
  });
  return server;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  startAuthServer();
}
