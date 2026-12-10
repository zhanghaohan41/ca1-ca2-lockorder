/**
 * TTL lock manager used by the order service.
 *
 * Design notes
 * - Locks are owned by an owner string (the authenticated user id).
 * - Expiry is evaluated lazily against an injectable clock, so tests are
 *   deterministic and do not sleep.
 * - release() is idempotent: releasing a missing or already expired lock
 *   returns false instead of throwing.
 * - snapshot()/restore() allow a process restart to recover active leases.
 */

export const LOCK_ERROR = Object.freeze({
  INVALID: "INVALID_ARGUMENT",
  LOCKED: "LOCKED",
  NOT_FOUND: "NOT_FOUND",
  FORBIDDEN: "FORBIDDEN",
  EXPIRED: "EXPIRED"
});

export class LockError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "LockError";
    this.code = code;
    Object.assign(this, details);
  }
}

function requireNonEmptyString(value, field) {
  if (typeof value !== "string") {
    throw new LockError(LOCK_ERROR.INVALID, field + " must be a string", { field });
  }
  const trimmed = value.trim();
  if (trimmed === "") {
    throw new LockError(LOCK_ERROR.INVALID, field + " must not be blank", { field });
  }
  return trimmed;
}

function requireTtl(ttlMs, minTtlMs, maxTtlMs) {
  if (!Number.isInteger(ttlMs) || ttlMs < minTtlMs || ttlMs > maxTtlMs) {
    throw new LockError(
      LOCK_ERROR.INVALID,
      "ttlMs must be an integer in [" + minTtlMs + ", " + maxTtlMs + "]",
      { field: "ttlMs", minTtlMs, maxTtlMs }
    );
  }
}

export class LockManager {
  #locks;
  #now;
  #minTtlMs;
  #maxTtlMs;
  #defaultTtlMs;
  #sequence;

  constructor({ now = Date.now, minTtlMs = 100, maxTtlMs = 30000, defaultTtlMs = 5000 } = {}) {
    this.#locks = new Map();
    this.#now = now;
    this.#minTtlMs = minTtlMs;
    this.#maxTtlMs = maxTtlMs;
    this.#defaultTtlMs = defaultTtlMs;
    this.#sequence = 0;
  }

  acquire(key, owner, ttlMs = this.#defaultTtlMs) {
    const normalizedKey = requireNonEmptyString(key, "key");
    const normalizedOwner = requireNonEmptyString(owner, "owner");
    requireTtl(ttlMs, this.#minTtlMs, this.#maxTtlMs);

    const existing = this.#locks.get(normalizedKey);
    if (existing && existing.expiresAt > this.#now()) {
      throw new LockError(
        LOCK_ERROR.LOCKED,
        "lock " + normalizedKey + " is held by " + existing.owner,
        { key: normalizedKey, owner: existing.owner, expiresAt: existing.expiresAt }
      );
    }
    if (existing) {
      this.#locks.delete(normalizedKey);
    }

    const now = this.#now();
    const record = {
      key: normalizedKey,
      owner: normalizedOwner,
      token: normalizedOwner + ":" + ++this.#sequence,
      acquiredAt: now,
      expiresAt: now + ttlMs
    };
    this.#locks.set(normalizedKey, record);
    return { ...record };
  }

  release(key, owner) {
    const normalizedKey = requireNonEmptyString(key, "key");
    const normalizedOwner = requireNonEmptyString(owner, "owner");
    const existing = this.#locks.get(normalizedKey);
    if (!existing) {
      return false;
    }
    if (existing.expiresAt <= this.#now()) {
      this.#locks.delete(normalizedKey);
      return false;
    }
    if (existing.owner !== normalizedOwner) {
      throw new LockError(
        LOCK_ERROR.FORBIDDEN,
        "lock " + normalizedKey + " is owned by " + existing.owner,
        { key: normalizedKey, owner: existing.owner }
      );
    }
    this.#locks.delete(normalizedKey);
    return true;
  }

  renew(key, owner, ttlMs = this.#defaultTtlMs) {
    const normalizedKey = requireNonEmptyString(key, "key");
    const normalizedOwner = requireNonEmptyString(owner, "owner");
    requireTtl(ttlMs, this.#minTtlMs, this.#maxTtlMs);

    const existing = this.#locks.get(normalizedKey);
    if (!existing) {
      throw new LockError(LOCK_ERROR.NOT_FOUND, "lock " + normalizedKey + " was not found", {
        key: normalizedKey
      });
    }
    if (existing.expiresAt <= this.#now()) {
      this.#locks.delete(normalizedKey);
      throw new LockError(LOCK_ERROR.EXPIRED, "lock " + normalizedKey + " has expired", {
        key: normalizedKey
      });
    }
    if (existing.owner !== normalizedOwner) {
      throw new LockError(
        LOCK_ERROR.FORBIDDEN,
        "lock " + normalizedKey + " is owned by " + existing.owner,
        { key: normalizedKey, owner: existing.owner }
      );
    }

    const now = this.#now();
    existing.expiresAt = now + ttlMs;
    existing.renewedAt = now;
    return { ...existing };
  }

  isLocked(key) {
    const normalizedKey = requireNonEmptyString(key, "key");
    const existing = this.#locks.get(normalizedKey);
    if (!existing) {
      return false;
    }
    if (existing.expiresAt <= this.#now()) {
      this.#locks.delete(normalizedKey);
      return false;
    }
    return true;
  }

  getOwner(key) {
    const normalizedKey = requireNonEmptyString(key, "key");
    const existing = this.#locks.get(normalizedKey);
    if (!existing) {
      return null;
    }
    if (existing.expiresAt <= this.#now()) {
      this.#locks.delete(normalizedKey);
      return null;
    }
    return existing.owner;
  }

  size() {
    return this.#locks.size;
  }

  purgeExpired() {
    const now = this.#now();
    let removed = 0;
    for (const [key, entry] of this.#locks) {
      if (entry.expiresAt <= now) {
        this.#locks.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  snapshot() {
    return {
      version: 1,
      takenAt: this.#now(),
      locks: [...this.#locks.values()].map((entry) => ({ ...entry }))
    };
  }

  restore(snapshot) {
    if (!snapshot || snapshot.version !== 1 || !Array.isArray(snapshot.locks)) {
      throw new LockError(LOCK_ERROR.INVALID, "snapshot has an unsupported shape", {
        field: "snapshot"
      });
    }
    const normalized = [];
    for (const entry of snapshot.locks) {
      if (
        !entry ||
        typeof entry.key !== "string" ||
        typeof entry.owner !== "string" ||
        typeof entry.expiresAt !== "number" ||
        typeof entry.acquiredAt !== "number"
      ) {
        throw new LockError(LOCK_ERROR.INVALID, "snapshot contains an invalid lock entry", {
          field: "snapshot"
        });
      }
      normalized.push({ ...entry });
    }
    this.#locks.clear();
    for (const entry of normalized) {
      this.#locks.set(entry.key, entry);
    }
    return normalized.length;
  }
}
