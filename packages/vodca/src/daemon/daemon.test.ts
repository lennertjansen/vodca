import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { silentLogger } from "../platform/log.ts";
import { resolvePaths } from "../platform/paths.ts";
import { Daemon } from "./daemon.ts";

test("idle daemon prunes expired items on its maintenance tick and clears latest_item_id", async () => {
  const home = mkdtempSync(join(tmpdir(), "vodca-maint-"));
  const d = new Daemon({
    paths: resolvePaths({ VODCA_HOME: home }),
    log: silentLogger,
    maintenanceIntervalMs: 50,
    inboxMaxAgeDays: 0.3 / 86_400,
  });
  try {
    await d.start();
    d.inbox.add({
      kind: "manual",
      agent: "manual",
      text: "short lived",
      text_hash: "h",
      source: { session_id: null, prompt_id: null, cwd: null, host: null, app_bundle_id: null },
    });
    d.state.update((s) => ({ ...s, latest_item_id: d.inbox.latest()?.id ?? null }));
    assert.equal(d.inbox.size(), 1);
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(d.inbox.size(), 0);
    assert.equal(d.state.get().latest_item_id, null);
  } finally {
    await d.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
