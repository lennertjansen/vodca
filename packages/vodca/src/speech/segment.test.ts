import assert from "node:assert/strict";
import { test } from "node:test";
import { cpLen, segment, sentences } from "./segment.ts";

const block = (text: string, heading = false) => ({
  text,
  chars: [...text].map((ch, i) => ({ ch, src: i })),
  src_start: 0,
  src_end: cpLen(text),
  heading,
});

test("sentences split on terminal punctuation", () => {
  assert.deepEqual(sentences("One. Two! Three? Four"), ["One.", "Two!", "Three?", "Four"]);
});

test("packs sentences to target without exceeding max", () => {
  const s = "This sentence is exactly fifty characters long, ok. ";
  const text = s.repeat(40).trim(); // 2000+ chars
  const segs = segment([block(text)], { target: 600, min: 300, max: 900 });
  for (const seg of segs) assert.ok(cpLen(seg.text) <= 900, `segment ${seg.index} too long`);
  assert.ok(segs.length >= 3);
  assert.equal(segs.map((x) => x.text).join(" "), text);
});

test("headings never merge with the following paragraph", () => {
  const segs = segment([block("Title", true), block("Body sentence one. Body sentence two.")]);
  assert.equal(segs.length, 2);
  assert.equal(segs[0]?.text, "Title");
});

test("a sentence longer than max is split at a clause boundary", () => {
  const long = `${"word ".repeat(100)}, ${"more ".repeat(100)}end.`;
  const segs = segment([block(long)], { max: 600, target: 400, min: 100 });
  for (const seg of segs) assert.ok(cpLen(seg.text) <= 600);
  assert.ok(segs.length >= 2);
});

test("short trailing fragment merges into predecessor", () => {
  const segs = segment([block(`${"A full sentence here. ".repeat(30)}Tiny end.`)], {
    target: 600,
    min: 300,
    max: 900,
  });
  const last = segs.at(-1);
  assert.ok(last && cpLen(last.text) >= 300);
});
