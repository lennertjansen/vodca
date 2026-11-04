import assert from "node:assert/strict";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileIdentity, UpgradeWatch } from "./upgrade.ts";

test("restarts only after a real replacement, and only when not busy", () => {
  const dir = mkdtempSync(join(tmpdir(), "vodca-up-"));
  try {
    const p = join(dir, "vodca");
    writeFileSync(p, "old");
    let busy = false;
    let restarts = 0;
    const w = new UpgradeWatch(
      p,
      () => busy,
      () => restarts++,
    );
    w.check();
    assert.equal(restarts, 0, "unchanged");
    rmSync(p);
    w.check();
    assert.equal(restarts, 0, "absent mid-swap is not a change");
    writeFileSync(`${p}.new`, "new build");
    renameSync(`${p}.new`, p);
    busy = true;
    w.check();
    assert.equal(restarts, 0, "busy waits");
    busy = false;
    w.check();
    assert.equal(restarts, 1);
    assert.notEqual(fileIdentity(p), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
