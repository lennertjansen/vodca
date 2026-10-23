import assert from "node:assert/strict";
import { test } from "node:test";
import { renderedOf } from "./chars.ts";
import { buildScript, itemOffset, resolveAnchor } from "./script.ts";

const cp = (s: string) => [...s];

test("a paragraph split across segments keeps distinct source ranges that map back exactly", () => {
  const sentences = Array.from(
    { length: 60 },
    (_, i) => `Sentence number ${String(i).padStart(2, "0")} has some words in it.`,
  );
  const src = sentences.join(" ");
  const script = buildScript(src);
  assert.ok(script.segments.length >= 3);
  const starts = script.segments.map((s) => s.src_start);
  assert.equal(new Set(starts).size, starts.length, "every segment has its own start");
  for (const seg of script.segments) {
    const text = cp(seg.text);
    for (const i of [0, Math.floor(text.length / 2), text.length - 1]) {
      assert.equal(cp(src)[itemOffset(seg, i)], text[i], `segment ${seg.index} cp ${i}`);
    }
  }
});

test("links, skipped code, markers and emoji keep the mapping exact for spoken text", () => {
  const src =
    "## Title 🎉\n\nSee [the docs](https://x.dev) and `parse()` now.\n\n```ts\nconst a = 1;\n```\n\nDone **well** 🎉.";
  const script = buildScript(src);
  const all = script.segments.map((s) => s.text).join(" | ");
  assert.equal(all, "Title 🎉 | See the docs and parse now. Done well 🎉.");
  const srcCps = cp(src);
  for (const seg of script.segments) {
    cp(seg.text).forEach((ch, i) => {
      const at = itemOffset(seg, i);
      if (ch !== " ")
        assert.equal(srcCps[at], ch, `"${ch}" at segment cp ${i} maps to item cp ${at}`);
    });
  }
  const body = script.segments[1];
  assert.ok(body);
  const docsAt = srcCps.join("").indexOf("docs");
  assert.equal(
    renderedOf(body.spans, [...src.slice(0, src.indexOf("docs"))].length),
    cp(body.text).join("").indexOf("docs"),
  );
  assert.ok(docsAt > 0);
});

test("max chars drops segments that start past the limit", () => {
  const src = Array.from(
    { length: 40 },
    (_, i) => `Line ${i} of a long reply that keeps going.`,
  ).join(" ");
  const full = buildScript(src);
  const capped = buildScript(src, { maxChars: 700 });
  assert.ok(capped.segments.length < full.segments.length);
  assert.ok(capped.segments.length >= 1);
});

test("a large reply builds under Node without overflowing the stack (review 08)", () => {
  const script = buildScript("An ordinary sentence. ".repeat(7000), { maxChars: 20000 });
  assert.ok(script.segments.length > 10);
});

test("saved positions resolve by item offset after the script changes (review 08)", () => {
  const intro = Array.from({ length: 16 }, (_, i) => `Intro sentence ${i} sets the scene a bit.`);
  const code = Array.from({ length: 20 }, (_, i) => `Hidden code sentence ${i}.`);
  const final = Array.from({ length: 10 }, (_, i) => `Final explanation sentence ${i} wraps up.`);
  const src = `${intro.join(" ")}\n\n\`\`\`\n${code.join("\n")}\n\`\`\`\n\n${final.join(" ")}`;
  const skip = buildScript(src);
  const read = buildScript(src, { codeBlocks: "read" });
  const seg = skip.segments[1];
  if (!seg) throw new Error("no segment 1");
  assert.ok(seg.text.startsWith("Final explanation"));
  const saved = { segment: 1, text_cp: 10, offset_cp: itemOffset(seg, 10) };
  assert.deepEqual(resolveAnchor(skip, saved), saved, "same script keeps the anchor");
  const moved = resolveAnchor(read, saved);
  const target = read.segments[moved.segment];
  assert.ok(target);
  assert.equal(itemOffset(target, moved.text_cp), saved.offset_cp);
  // An offset inside code that is no longer spoken resumes at the next spoken segment.
  const inCode = [...src].join("").indexOf("Hidden code sentence 5");
  const back = resolveAnchor(skip, {
    segment: 1,
    text_cp: 0,
    offset_cp: [...src.slice(0, inCode)].length,
  });
  assert.equal(back.segment, 1);
  assert.equal(back.text_cp, 0);
});
