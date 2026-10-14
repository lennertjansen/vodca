import assert from "node:assert/strict";
import { test } from "node:test";
import { AudioBuffer } from "./buffer.ts";

test("odd provider byte counts are carried so samples stay aligned, reads span parts", async () => {
  const b = new AudioBuffer("k");
  b.append(new Uint8Array([1, 2, 3]));
  assert.equal(b.frames, 1);
  b.append(new Uint8Array([4, 5, 6, 7]));
  assert.equal(b.frames, 3);
  assert.deepEqual([...b.read(0, 3)], [1, 2, 3, 4, 5, 6]);
  assert.deepEqual([...b.read(1, 1)], [3, 4]);
  let woke = false;
  const w = b.waitFor(3).then(() => {
    woke = true;
  });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(woke, false);
  b.finish();
  await w;
  assert.equal(woke, true);
});
