import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { silentLogger } from "../platform/log.ts";
import { resolvePaths } from "../platform/paths.ts";
import { FakeProvider } from "../synth/fake.ts";
import { Daemon } from "./daemon.ts";
import { appendLedger } from "./usage.ts";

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

test("review 14: an undeletable quarantine file neither stops the daemon starting nor crashes its cleanup", async () => {
  const home = mkdtempSync(join(tmpdir(), "vodca-qperm-"));
  const paths = resolvePaths({ VODCA_HOME: home });
  mkdirSync(paths.quarantine, { recursive: true });
  const old = (Date.now() - 20 * 86_400_000) / 1000;
  for (const f of ["old.json", "old.json.reason"]) {
    writeFileSync(join(paths.quarantine, f), "x");
    utimesSync(join(paths.quarantine, f), old, old);
  }
  chmodSync(paths.quarantine, 0o500); // files inside cannot be deleted
  const d = new Daemon({ paths, log: silentLogger, maintenanceIntervalMs: 50 });
  try {
    await d.start(); // startup cleanup hits the undeletable file and carries on
    await new Promise((r) => setTimeout(r, 300)); // several hourly-style runs
    assert.ok(
      existsSync(join(paths.quarantine, "old.json")),
      "still there, and the daemon still runs",
    );
    chmodSync(paths.quarantine, 0o700);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(existsSync(join(paths.quarantine, "old.json")), false, "removed once it can be");
  } finally {
    chmodSync(paths.quarantine, 0o700);
    await d.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("daily character budget resets across midnight without restarting the daemon", async () => {
  const home = mkdtempSync(join(tmpdir(), "vodca-midnight-"));
  const paths = resolvePaths({ VODCA_HOME: home });
  writeFileSync(paths.config, "[limits]\ndaily_char_budget = 20\n");
  const today = new Date();
  let clock = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1, 23, 59, 0);
  appendLedger(paths.usage, {
    ts: clock.toISOString(),
    item_id: "01OLD",
    segment: 0,
    chars: 20,
    credits: 20,
    request_id: "r1",
    status: "ok",
    ttfb_ms: 10,
    total_ms: 20,
  });
  const provider = new FakeProvider({ secondsPerChar: 0.01 });
  const d = new Daemon({ paths, log: silentLogger, provider, now: () => clock });
  try {
    // Same day: budget is full, synthesis is refused.
    const blocked = d.synth.get({ itemId: "01A", segment: 0, text: "hello" });
    assert.equal(blocked.error?.kind, "budget");
    // Next day: chars_today resets to 0 and synthesis proceeds without a restart.
    clock = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 1, 0);
    const next = d.synth.get({ itemId: "01B", segment: 0, text: "hello" });
    while (!next.done) await next.waitFor(Number.MAX_SAFE_INTEGER);
    assert.equal(next.error, null);
    assert.equal(provider.requests.length, 1);
    assert.equal(d.state.get().usage.chars_today, 5);
  } finally {
    await d.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
