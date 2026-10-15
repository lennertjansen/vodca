import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type RenderOptions, renderBlocks } from "./render.ts";
import { buildScript, itemOffset } from "./script.ts";

const dir = join(import.meta.dirname, "..", "..", "..", "..", "fixtures", "speech");

interface Fixture {
  options?: RenderOptions;
  blocks: { text: string; heading: boolean }[];
}

const names = readdirSync(dir).filter((n) => n.endsWith(".md"));

test("at least 40 speech fixtures", () => {
  assert.ok(names.length >= 40, `${names.length} fixtures`);
});

for (const name of names) {
  const src = readFileSync(join(dir, name), "utf8");
  const fx: Fixture = JSON.parse(readFileSync(join(dir, name.replace(/\.md$/, ".json")), "utf8"));
  const opts = fx.options ?? {};

  test(`speech fixture ${name}`, () => {
    const got = renderBlocks(src, opts).map(({ text, heading }) => ({ text, heading }));
    assert.deepEqual(got, fx.blocks);
  });

  test(`speech fixture ${name}: spoken code points map back to themselves`, () => {
    const srcCps = [...src];
    const script = buildScript(src, opts);
    for (const seg of script.segments) {
      assert.ok(seg.src_start <= seg.src_end);
      [...seg.text].forEach((ch, i) => {
        for (const s of seg.spans) {
          if (i >= s.text_start && i < s.text_start + s.length && !/\s/.test(ch))
            assert.equal(srcCps[itemOffset(seg, i)], ch, `segment ${seg.index} cp ${i}`);
        }
      });
    }
  });

  test(`speech fixture ${name}: nothing unspeakable leaks`, () => {
    const text = renderBlocks(src, opts)
      .map((b) => b.text)
      .join("\n");
    if (opts.raw) return;
    assert.doesNotMatch(text, /https?:\/\//, "URL scheme");
    assert.doesNotMatch(text, /```|~~~|\*\*|__|^#+ /m, "markdown markers");
    if (opts.redact !== false)
      assert.doesNotMatch(
        text,
        /sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}/,
      );
  });
}

test("source ranges are code point offsets into the original", () => {
  const src = "🎉 first\n\nsecond **b**";
  const [a, b] = renderBlocks(src);
  assert.equal(a?.src_start, 0);
  assert.equal(a?.src_end, 7);
  assert.equal([...src].slice(b?.src_start, b?.src_end).join(""), "second **b**");
});
