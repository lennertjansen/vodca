import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SegmentCache } from "./cache.ts";

const align = { chars: ["a"], startMs: [0], endMs: [10] };

test("eviction is least recently read, and removes pcm and alignment together", () => {
  const dir = mkdtempSync(join(tmpdir(), "vodca-cache-"));
  try {
    const kb = new Uint8Array(1000);
    const cache = new SegmentCache(dir, 2500);
    cache.put("a", kb, align);
    cache.put("b", kb, align);
    const old = new Date(Date.now() - 60_000);
    const older = new Date(Date.now() - 120_000);
    for (const f of ["a.pcm", "a.align.json"]) utimesSync(join(dir, f), older, older);
    for (const f of ["b.pcm", "b.align.json"]) utimesSync(join(dir, f), old, old);
    assert.ok(cache.get("a"), "reading a makes it the most recent");
    cache.put("c", kb, align);
    assert.ok(cache.get("a"));
    assert.equal(cache.get("b"), null);
    assert.equal(existsSync(join(dir, "b.align.json")), false, "alignment evicted with its pcm");
    assert.deepEqual(readdirSync(dir).sort(), ["a.align.json", "a.pcm", "c.align.json", "c.pcm"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a broken or half-missing entry is a miss, not an error", () => {
  const dir = mkdtempSync(join(tmpdir(), "vodca-cache-"));
  try {
    const cache = new SegmentCache(dir);
    cache.put("x", new Uint8Array(10), align);
    writeFileSync(join(dir, "x.align.json"), "{not json");
    assert.equal(cache.get("x"), null);
    cache.put("y", new Uint8Array(10), align);
    rmSync(join(dir, "y.align.json"));
    assert.equal(cache.get("y"), null);
    cache.put("z", new Uint8Array(10), null);
    assert.deepEqual(
      cache.get("z")?.alignment,
      null,
      "entries stored without alignment stay valid",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
