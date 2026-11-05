import assert from "node:assert/strict";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileIdentity, UpgradeWatch } from "./upgrade.ts";

test("restarts only after a real replacement, and only when retiring is allowed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vodca-up-"));
  try {
    const p = join(dir, "vodca");
    writeFileSync(p, "old");
    let busy = false;
    let restarts = 0;
    const w = new UpgradeWatch(
      p,
      async () => !busy,
      () => restarts++,
    );
    await w.check();
    assert.equal(restarts, 0, "unchanged");
    rmSync(p);
    await w.check();
    assert.equal(restarts, 0, "absent mid-swap is not a change");
    writeFileSync(`${p}.new`, "new build");
    renameSync(`${p}.new`, p);
    busy = true;
    await w.check();
    assert.equal(restarts, 0, "busy waits");
    busy = false;
    await w.check();
    assert.equal(restarts, 1);
    assert.notEqual(fileIdentity(p), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
