import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Inbox } from "./inbox.ts";

const partial = (text: string, session = "s") => ({
  kind: "reply" as const,
  agent: "claude-code",
  text,
  text_hash: `h-${text}`,
  source: { session_id: session, prompt_id: null, cwd: null, host: null, app_bundle_id: null },
});

test("add, list newest first, get, latest, persistence across reload", () => {
  const dir = mkdtempSync(join(tmpdir(), "vodca-inbox-"));
  try {
    const inbox = new Inbox({ dir, maxAgeDays: 100000 });
    const a = inbox.add(partial("one"), new Date("2026-01-01T00:00:00Z"));
    const b = inbox.add(partial("two"), new Date("2026-01-01T00:00:01Z"));
    assert.ok(a && b);
    assert.equal(inbox.latest()?.id, b.id);
    assert.deepEqual(
      inbox.list().map((i) => i.preview),
      ["two", "one"],
    );
    assert.equal(inbox.get(a.id)?.text, "one");
    const again = new Inbox({ dir, maxAgeDays: 100000 });
    assert.equal(again.size(), 2);
    assert.equal(again.latest()?.id, b.id);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("duplicate within the window is dropped, outside it is kept", () => {
  const dir = mkdtempSync(join(tmpdir(), "vodca-inbox-"));
  try {
    const inbox = new Inbox({ dir, dedupeWindowMs: 10_000, maxAgeDays: 100000 });
    const t = new Date("2026-01-01T00:00:00Z");
    assert.ok(inbox.add(partial("same"), t));
    assert.equal(inbox.add(partial("same"), new Date(t.getTime() + 5000)), null);
    assert.ok(inbox.add(partial("same", "other-session"), new Date(t.getTime() + 5000)));
    assert.ok(inbox.add(partial("same"), new Date(t.getTime() + 20_000)));
    assert.equal(inbox.size(), 3);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("prunes by count and age", () => {
  const dir = mkdtempSync(join(tmpdir(), "vodca-inbox-"));
  try {
    const inbox = new Inbox({ dir, maxItems: 2, maxAgeDays: 1 });
    const now = Date.now();
    inbox.add(partial("old"), new Date(now - 3 * 86_400_000));
    inbox.add(partial("a"), new Date(now - 3000));
    inbox.add(partial("b"), new Date(now - 2000));
    inbox.add(partial("c"), new Date(now - 1000));
    assert.deepEqual(
      inbox.list().map((i) => i.preview),
      ["c", "b"],
    );
    assert.equal(readdirSync(dir).filter((f) => f.endsWith(".json")).length, 2);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("explicit ids are kept, ordering is by id live and after reload, a replayed id is a duplicate", () => {
  const dir = mkdtempSync(join(tmpdir(), "vodca-inbox-"));
  try {
    const inbox = new Inbox({ dir, maxAgeDays: 100000 });
    const t = new Date("2026-01-01T00:00:00Z");
    inbox.add(partial("b"), t, "01M4P00000000000000000000B");
    inbox.add(partial("a"), t, "01M4P00000000000000000000A");
    inbox.add(partial("c"), t, "01M4P00000000000000000000C");
    const live = inbox.list().map((i) => i.id);
    assert.deepEqual(live, [
      "01M4P00000000000000000000C",
      "01M4P00000000000000000000B",
      "01M4P00000000000000000000A",
    ]);
    assert.equal(
      new Inbox({ dir, maxAgeDays: 100000 })
        .list()
        .map((i) => i.id)
        .join(),
      live.join(),
    );
    assert.equal(inbox.add(partial("other text"), t, "01M4P00000000000000000000B"), null);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
