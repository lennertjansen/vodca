import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { readAll } from "./hook.ts";

test("readAll caps, resolves once, and drops excess data without buffering it", async () => {
  const s = new PassThrough();
  let resolved = 0;
  const p = readAll(s, 4 * 1024 * 1024).then((v) => {
    resolved++;
    return v;
  });
  const mb = Buffer.alloc(1024 * 1024, 120);
  for (let i = 0; i < 12; i++) s.write(mb);
  s.end();
  const text = await p;
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(text.length, 4 * 1024 * 1024);
  assert.equal(resolved, 1);
  assert.ok(s.listenerCount("data") <= 1, "at most one data listener left (the discarding one)");
});
