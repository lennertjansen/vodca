import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Item, ItemSummary } from "vodca-client";
import { fixture, type Harness, PERF, startDaemon, waitFor } from "./harness.ts";

let h: Harness;
before(async () => {
  h = await startDaemon();
});
after(async () => {
  await h.stop();
});

test("hook spools a Stop payload and the daemon turns it into an inbox item", async () => {
  const r = h.run(["hook", "claude-code"], fixture("hooks/claude-code/stop-ghostty.json"));
  assert.equal(r.code, 0);
  assert.equal(r.stdout, "");
  assert.ok(r.ms < 200 * PERF, `hook took ${r.ms.toFixed(0)} ms`);
  const c = await h.client();
  const items = await waitFor(async () => {
    const list = await c.request<ItemSummary[]>("inbox.list", { limit: 5 });
    return list.length > 0 ? list : undefined;
  });
  assert.equal(items.length, 1);
  assert.equal(items[0]?.agent, "claude-code");
  assert.equal(items[0]?.kind, "reply");
  const item = await c.request<Item>("inbox.get", { id: items[0]?.id });
  assert.match(item.text, /^I moved the parser/);
  assert.equal(item.source.session_id, "8f0e38c3-0000-4000-8000-000000000001");
  c.close();
  assert.equal(h.run(["inbox"]).stdout.split("\n").filter(Boolean).length, 1);
  assert.match(h.run(["status"]).stdout, /latest\s+01/);
});

test("duplicate payload within the window is dropped", async () => {
  h.run(["hook", "claude-code"], fixture("hooks/claude-code/stop-ghostty.json"));
  await new Promise((r) => setTimeout(r, 300));
  const c = await h.client();
  const list = await c.request<ItemSummary[]>("inbox.list", { limit: 10 });
  c.close();
  assert.equal(list.length, 1);
});

test("non-Stop and empty payloads are quarantined with a reason, hook still exits 0", async () => {
  for (const f of [
    "hooks/claude-code/subagent-stop.json",
    "hooks/claude-code/stop-empty-message.json",
  ]) {
    const r = h.run(["hook", "claude-code"], fixture(f));
    assert.equal(r.code, 0);
    assert.equal(r.stdout, "");
  }
  const q = join(h.home, "spool", "quarantine");
  const reasons = await waitFor(async () => {
    const files = readdirSync(q).filter((n) => n.endsWith(".reason"));
    return files.length >= 2 ? files : undefined;
  });
  const texts = reasons.map((n) => readFileSync(join(q, n), "utf8").trim()).sort();
  assert.deepEqual(texts, ["empty reply text", "hook_event_name SubagentStop"]);
});

test("Cursor's replay of Claude Code hooks is dropped, not quarantined", async () => {
  const q = join(h.home, "spool", "quarantine");
  const before = readdirSync(q).length;
  const r = h.run(["hook", "claude-code"], fixture("hooks/claude-code/cursor-replay-ignored.json"));
  assert.equal(r.code, 0);
  const spool = join(h.home, "spool");
  await waitFor(async () => readdirSync(spool).filter((n) => n.endsWith(".json")).length === 0);
  assert.equal(readdirSync(q).length, before, "nothing new in quarantine");
});

test("hook fuzz: junk, empty, huge stdin never breaks the agent", () => {
  const cases = ["", "not json at all", "{", "\u0000\u0001\u0002", "x".repeat(5 * 1024 * 1024)];
  for (const input of cases) {
    const r = h.run(["hook", "claude-code"], input);
    assert.equal(r.code, 0, `exit for ${input.slice(0, 10)}`);
    assert.equal(r.stdout, "");
  }
});

test("hook with no daemon running still spools and exits 0", async () => {
  const { spawnSync } = await import("node:child_process");
  const { mkdtempSync, readdirSync: rd, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join: j } = await import("node:path");
  const { BIN } = await import("./harness.ts");
  const home = mkdtempSync(j(tmpdir(), "vodca-e2e-nodaemon-"));
  try {
    const t = performance.now();
    const r = spawnSync(BIN, ["hook", "claude-code"], {
      env: { ...process.env, VODCA_HOME: home },
      input: fixture("hooks/claude-code/stop-ghostty.json"),
      encoding: "utf8",
    });
    const ms = performance.now() - t;
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
    assert.ok(ms < 300 * PERF, `took ${ms.toFixed(0)} ms`);
    assert.equal(rd(j(home, "spool")).filter((n) => n.endsWith(".json")).length, 1);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("spooled envelope from before the daemon started is ingested at startup", async () => {
  const { spawnSync } = await import("node:child_process");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join: j } = await import("node:path");
  const { BIN } = await import("./harness.ts");
  const home = mkdtempSync(j(tmpdir(), "vodca-e2e-late-"));
  try {
    spawnSync(BIN, ["hook", "claude-code"], {
      env: { ...process.env, VODCA_HOME: home },
      input: fixture("hooks/claude-code/stop-ghostty.json"),
    });
    const { spawn } = await import("node:child_process");
    const { existsSync } = await import("node:fs");
    const d = spawn(BIN, ["daemon", "run"], {
      env: { ...process.env, VODCA_HOME: home },
      stdio: "ignore",
    });
    const sock = j(home, "vodcad.sock");
    await waitFor(async () => existsSync(sock));
    const { connect } = await import("vodca-client");
    const c = await connect(sock, { client: "test", version: "0" });
    const list = await waitFor(async () => {
      const l = await c.request<ItemSummary[]>("inbox.list");
      return l.length ? l : undefined;
    });
    assert.equal(list.length, 1);
    await c.request("shutdown");
    c.close();
    await new Promise<void>((r) => d.once("exit", () => r()));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
