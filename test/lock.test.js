import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { LockManager, LockError, LOCK_ERROR } from "../src/lock.js";

function fakeClock(start = 1_000_000) {
  const state = { t: start };
  return {
    now: () => state.t,
    advance(ms) {
      state.t += ms;
    },
    set(value) {
      state.t = value;
    }
  };
}

function manager() {
  const clock = fakeClock();
  return { clock, locks: new LockManager({ now: clock.now }) };
}

describe("A. 输入校验与边界", () => {
  test("rejects non-string and blank keys", () => {
    const { locks } = manager();
    assert.throws(() => locks.acquire(42, "u1"), (error) => error.code === LOCK_ERROR.INVALID);
    assert.throws(() => locks.acquire("   ", "u1"), (error) => error.code === LOCK_ERROR.INVALID);
  });

  test("rejects blank owners", () => {
    const { locks } = manager();
    assert.throws(() => locks.acquire("order:SKU-1", "  "), (error) => error.code === LOCK_ERROR.INVALID);
  });

  test("rejects non-integer and out-of-range TTL values", () => {
    const { locks } = manager();
    for (const ttl of [0, 99, 30001, 1.5]) {
      assert.throws(
        () => locks.acquire("order:SKU-1", "u1", ttl),
        (error) => error.code === LOCK_ERROR.INVALID,
        "ttl " + ttl + " should be rejected"
      );
    }
  });

  test("normalizes surrounding whitespace in key and owner", () => {
    const { locks } = manager();
    const lease = locks.acquire("  order:SKU-1  ", "  u1  ");
    assert.equal(lease.key, "order:SKU-1");
    assert.equal(lease.owner, "u1");
    assert.equal(locks.getOwner("order:SKU-1"), "u1");
  });
});

describe("B. 权限与所有权", () => {
  test("rejects release by a non-owner", () => {
    const { locks } = manager();
    locks.acquire("order:SKU-1", "u1");
    assert.throws(() => locks.release("order:SKU-1", "u2"), (error) => error.code === LOCK_ERROR.FORBIDDEN);
    assert.equal(locks.getOwner("order:SKU-1"), "u1");
  });

  test("rejects renew by a non-owner", () => {
    const { locks } = manager();
    locks.acquire("order:SKU-1", "u1");
    assert.throws(() => locks.renew("order:SKU-1", "u2"), (error) => error.code === LOCK_ERROR.FORBIDDEN);
  });
});

describe("C. 并发与互斥", () => {
  test("rejects a second acquire while the lease is active", () => {
    const { locks } = manager();
    locks.acquire("order:SKU-1", "u1", 5000);
    assert.throws(
      () => locks.acquire("order:SKU-1", "u2", 5000),
      (error) => error.code === LOCK_ERROR.LOCKED && error.owner === "u1"
    );
  });

  test("allows different keys to be held concurrently", () => {
    const { locks } = manager();
    locks.acquire("order:SKU-1", "u1");
    locks.acquire("order:SKU-2", "u2");
    assert.equal(locks.size(), 2);
    assert.equal(locks.isLocked("order:SKU-1"), true);
    assert.equal(locks.isLocked("order:SKU-2"), true);
  });

  test("allows the key to be acquired again after release", () => {
    const { locks } = manager();
    locks.acquire("order:SKU-1", "u1");
    assert.equal(locks.release("order:SKU-1", "u1"), true);
    const lease = locks.acquire("order:SKU-1", "u2");
    assert.equal(lease.owner, "u2");
  });
});

describe("D. 时间与过期", () => {
  test("allows re-acquire after the previous lease expired", () => {
    const { clock, locks } = manager();
    const first = locks.acquire("order:SKU-1", "u1", 1000);
    clock.advance(1000);
    const second = locks.acquire("order:SKU-1", "u2", 1000);
    assert.equal(second.owner, "u2");
    assert.notEqual(second.token, first.token);
  });

  test("reports unlocked and no owner after expiry", () => {
    const { clock, locks } = manager();
    locks.acquire("order:SKU-1", "u1", 1000);
    locks.acquire("order:SKU-2", "u2", 1000);
    clock.advance(1001);
    assert.equal(locks.getOwner("order:SKU-1"), null);
    assert.equal(locks.isLocked("order:SKU-2"), false);
    assert.equal(locks.isLocked("order:SKU-1"), false);
    assert.equal(locks.getOwner("order:SKU-2"), null);
  });

  test("renew extends the lease expiry", () => {
    const { clock, locks } = manager();
    locks.acquire("order:SKU-1", "u1", 1000);
    clock.advance(800);
    const renewed = locks.renew("order:SKU-1", "u1", 2000);
    assert.equal(renewed.expiresAt, clock.now() + 2000);
    clock.advance(1500);
    assert.equal(locks.isLocked("order:SKU-1"), true);
  });

  test("renew of an unknown key fails with NOT_FOUND", () => {
    const { locks } = manager();
    assert.throws(() => locks.renew("order:NOPE", "u1"), (error) => error.code === LOCK_ERROR.NOT_FOUND);
  });

  test("renew of an expired key fails with EXPIRED and purges it", () => {
    const { clock, locks } = manager();
    locks.acquire("order:SKU-1", "u1", 500);
    clock.advance(501);
    assert.throws(() => locks.renew("order:SKU-1", "u1"), (error) => error.code === LOCK_ERROR.EXPIRED);
    assert.equal(locks.size(), 0);
  });
});

describe("E. 状态机与幂等", () => {
  test("release is idempotent and returns false the second time", () => {
    const { locks } = manager();
    locks.acquire("order:SKU-1", "u1");
    assert.equal(locks.release("order:SKU-1", "u1"), true);
    assert.equal(locks.release("order:SKU-1", "u1"), false);
  });

  test("release of an unknown key returns false", () => {
    const { locks } = manager();
    assert.equal(locks.release("order:NOPE", "u1"), false);
  });

  test("release of an expired lease returns false and purges it", () => {
    const { clock, locks } = manager();
    locks.acquire("order:SKU-1", "u1", 500);
    clock.advance(501);
    assert.equal(locks.release("order:SKU-1", "u1"), false);
    assert.equal(locks.size(), 0);
  });

  test("purgeExpired removes only expired entries", () => {
    const { clock, locks } = manager();
    locks.acquire("order:SKU-1", "u1", 1000);
    locks.acquire("order:SKU-2", "u2", 5000);
    clock.advance(1001);
    assert.equal(locks.purgeExpired(), 1);
    assert.equal(locks.size(), 1);
    assert.equal(locks.getOwner("order:SKU-2"), "u2");
  });
});

describe("F. 故障与恢复", () => {
  test("snapshot and restore preserve active leases", () => {
    const { clock, locks } = manager();
    locks.acquire("order:SKU-1", "u1", 5000);
    locks.acquire("order:SKU-2", "u2", 6000);
    const snapshot = locks.snapshot();
    const restored = new LockManager({ now: clock.now });
    assert.equal(restored.restore(snapshot), 2);
    assert.equal(restored.getOwner("order:SKU-1"), "u1");
    assert.equal(restored.isLocked("order:SKU-2"), true);
    assert.equal(restored.snapshot().version, 1);
  });

  test("restore rejects malformed snapshots without clearing current state", () => {
    const { locks } = manager();
    locks.acquire("order:SKU-1", "u1");
    const invalidShapes = [null, { version: 2, locks: [] }, { version: 1, locks: {} }];
    for (const snapshot of invalidShapes) {
      assert.throws(() => locks.restore(snapshot), (error) => error.code === LOCK_ERROR.INVALID);
    }
    assert.throws(
      () => locks.restore({ version: 1, locks: [{ key: "x", owner: "u1", expiresAt: "soon" }] }),
      (error) => error.code === LOCK_ERROR.INVALID
    );
    assert.equal(locks.getOwner("order:SKU-1"), "u1");
    assert.equal(locks.size(), 1);
  });
});
