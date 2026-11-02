import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { silentLogger } from "../platform/log.ts";
import { Inbox } from "./inbox.ts";
import { Spool } from "./spool.ts";

const DAY = 86_400_000;

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "vodca-spool-"));
  const spool = new Spool({
    dir: join(dir, "spool"),
    quarantineDir: join(dir, "spool", "quarantine"),
    inbox: new Inbox({ dir: join(dir, "inbox") }),
    log: silentLogger,
  });
  const q = join(dir, "spool", "quarantine");
  /** A quarantined envelope and its reason, quarantined `ageDays` ago. */
  const put = (name: string, ageDays: number, now: number) => {
    const t = (now - ageDays * DAY) / 1000;
    for (const f of [`${name}.json`, `${name}.json.reason`]) {
      writeFileSync(join(q, f), "x");
      utimesSync(join(q, f), t, t);
    }
  };
  return { dir, spool, q, put };
}

test("quarantine keeps what the inbox keeps: 14 days, newest 500, reason sidecars with their payload", () => {
  const s = setup();
  const now = Date.now();
  try {
    s.put("old", 15, now);
    s.put("recent", 1, now);
    s.spool.pruneQuarantine(now);
    assert.equal(existsSync(join(s.q, "old.json")), false);
    assert.equal(existsSync(join(s.q, "old.json.reason")), false);
    assert.ok(existsSync(join(s.q, "recent.json")));
    assert.ok(existsSync(join(s.q, "recent.json.reason")));

    for (let i = 0; i < 505; i++) s.put(`n${String(i).padStart(3, "0")}`, i / 1000, now);
    s.spool.pruneQuarantine(now, { maxFiles: 500 });
    const left = readdirSync(s.q).filter((n) => n.endsWith(".json"));
    assert.equal(left.length, 500);
    assert.ok(left.includes("n000.json"), "newest kept");
    assert.ok(!left.includes("recent.json"), "oldest beyond the cap go first");
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});

test("a reason left behind by an earlier run is cleaned up", () => {
  const s = setup();
  try {
    writeFileSync(join(s.q, "gone.json.reason"), "x");
    s.spool.pruneQuarantine();
    assert.equal(existsSync(join(s.q, "gone.json.reason")), false);
  } finally {
    rmSync(s.dir, { recursive: true, force: true });
  }
});
