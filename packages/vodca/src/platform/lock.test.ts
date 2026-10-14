import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { acquireLock } from "./lock.ts";

test("second acquire fails while held, stale lock is taken over, release only removes own lock", () => {
  const dir = mkdtempSync(join(tmpdir(), "vodca-lock-"));
  const path = join(dir, "x.lock");
  try {
    const a = acquireLock(path);
    assert.ok(a.ok);
    const b = acquireLock(path);
    assert.equal(b.ok, false);
    assert.equal(!b.ok && b.pid, process.pid);
    a.release();
    assert.equal(existsSync(path), false);
    writeFileSync(path, "999999\n");
    const c = acquireLock(path);
    assert.ok(c.ok);
    assert.equal(readFileSync(path, "utf8").trim(), String(process.pid));
    writeFileSync(path, "1\n");
    c.release();
    assert.equal(existsSync(path), true, "lock now names another pid, left alone");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
