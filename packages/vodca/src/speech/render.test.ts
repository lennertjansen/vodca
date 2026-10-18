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

/** Anything in a fixture source that looks like a credential, markup included. */
const KEYISH = /(?:sk-ant|sk-proj|ghp_|AKIA|eyJ|sk_)[A-Za-z0-9_\-`*.]{14,}/g;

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
    // Raw mode keeps markup on purpose, never keys (review 08).
    if (!opts.raw) {
      assert.doesNotMatch(text, /https?:\/\//i, "URL scheme");
      assert.doesNotMatch(text, /```|~~~|\*\*|__|^#+ /m, "markdown markers");
    }
    if (opts.redact === false) return;
    // Separators squeezed out on both sides, so a key broken up by markup or spaces still counts.
    const squeezed = text.replace(/[^A-Za-z0-9]/g, "");
    for (const m of src.matchAll(KEYISH)) {
      const key = m[0].replace(/[^A-Za-z0-9]/g, "");
      for (let i = 0; i + 12 <= key.length; i += 6)
        assert.ok(!squeezed.includes(key.slice(i, i + 12)), `key material ${key.slice(i, i + 12)}`);
    }
    assert.doesNotMatch(text, /PRIVATE KEY|U1lOVEhFVElD/, "PEM");
  });
}

test("source ranges are code point offsets into the original", () => {
  const src = "🎉 first\n\nsecond **b**";
  const [a, b] = renderBlocks(src);
  assert.equal(a?.src_start, 0);
  assert.equal(a?.src_end, 7);
  assert.equal([...src].slice(b?.src_start, b?.src_end).join(""), "second **b**");
});
