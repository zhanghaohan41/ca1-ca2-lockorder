import crypto from "node:crypto";

const DEFAULT_SECRET = "dev-secret-change-me";
const DEFAULT_TTL_SECONDS = 3600;

export function tokenSecret() {
  return process.env.AUTH_SECRET || DEFAULT_SECRET;
}

function sign(encoded, secret) {
  return crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
}

export function signToken(payload, options = {}) {
  const secret = options.secret || tokenSecret();
  const ttlSeconds = options.ttlSeconds ?? DEFAULT_TTL_SECONDS;
  const issuedAt = options.now ?? Math.floor(Date.now() / 1000);
  const body = { ...payload, iat: issuedAt, exp: issuedAt + ttlSeconds };
  const encoded = Buffer.from(JSON.stringify(body), "utf8").toString("base64url");
  return encoded + "." + sign(encoded, secret);
}

export function verifyToken(token, options = {}) {
  if (typeof token !== "string") {
    return null;
  }
  const secret = options.secret || tokenSecret();
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return null;
  }
  const [encoded, signature] = parts;
  const expected = sign(encoded, secret);
  const providedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (
    providedBuffer.length !== expectedBuffer.length ||
    !crypto.timingSafeEqual(providedBuffer, expectedBuffer)
  ) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!payload || typeof payload.exp !== "number" || payload.exp <= now) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}
