import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { renderBlocks } from "./render.ts";

const dir = join(import.meta.dirname, "..", "..", "..", "..", "fixtures", "speech");

for (const name of readdirSync(dir).filter((n) => n.endsWith(".md"))) {
  test(`speech fixture ${name}`, () => {
    const src = readFileSync(join(dir, name), "utf8");
    const expected = JSON.parse(readFileSync(join(dir, name.replace(/\.md$/, ".json")), "utf8"));
    const got = renderBlocks(src).map(({ text, heading }) => ({ text, heading }));
    assert.deepEqual(got, expected.blocks);
  });
}

test("source ranges are code point offsets into the original", () => {
  const src = "🎉 first\n\nsecond **b**";
  const [a, b] = renderBlocks(src);
  assert.equal(a?.src_start, 0);
  assert.equal(a?.src_end, 7);
  assert.equal([...src].slice(b?.src_start, b?.src_end).join(""), "second **b**");
});
