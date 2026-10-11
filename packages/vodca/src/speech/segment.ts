import type { Block } from "./render.ts";

export interface Segment {
  index: number;
  text: string;
  src_start: number;
  src_end: number;
}

export interface SegmentOptions {
  target?: number;
  min?: number;
  max?: number;
}

/** Spec 04 segmentation: sentences packed into 300-900 code point segments, never across headings. */
export function segment(blocks: Block[], opts: SegmentOptions = {}): Segment[] {
  const target = opts.target ?? 600;
  const max = opts.max ?? 900;
  const min = opts.min ?? 300;
  const out: Segment[] = [];
  const hardBefore = new Set<number>(); // segment indexes that must not merge into their predecessor
  let cur: { parts: string[]; len: number; start: number; end: number } | null = null;

  const flush = () => {
    if (!cur) return;
    out.push({
      index: out.length,
      text: cur.parts.join(" "),
      src_start: cur.start,
      src_end: cur.end,
    });
    cur = null;
  };

  for (const block of blocks) {
    if (block.heading) {
      flush();
      hardBefore.add(out.length);
      hardBefore.add(out.length + 1);
    }
    for (const s of sentences(block.text)) {
      for (const piece of splitLong(s, max)) {
        const len = cpLen(piece);
        if (cur && cur.len + 1 + len > max) flush();
        if (cur && cur.len >= target) flush();
        if (!cur) cur = { parts: [], len: 0, start: block.src_start, end: block.src_end };
        cur.parts.push(piece);
        cur.len += (cur.parts.length > 1 ? 1 : 0) + len;
        cur.end = block.src_end;
      }
    }
    if (block.heading) flush();
  }
  flush();

  // Merge a trailing fragment that is below min into its predecessor when that keeps the max.
  for (let i = out.length - 1; i > 0; i--) {
    const a = out[i - 1];
    const b = out[i];
    if (
      a &&
      b &&
      !hardBefore.has(i) &&
      cpLen(b.text) < min &&
      cpLen(a.text) + 1 + cpLen(b.text) <= max
    ) {
      a.text = `${a.text} ${b.text}`;
      a.src_end = b.src_end;
      out.splice(i, 1);
    }
  }
  return out.map((s, i) => ({ ...s, index: i }));
}

const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });

export function sentences(text: string): string[] {
  const res: string[] = [];
  for (const { segment: s } of segmenter.segment(text)) {
    const t = s.trim();
    if (t) res.push(t);
  }
  return res;
}

function splitLong(sentence: string, max: number): string[] {
  if (cpLen(sentence) <= max) return [sentence];
  const chars = [...sentence];
  const out: string[] = [];
  let rest = chars;
  while (rest.length > max) {
    let cut = -1;
    for (let i = max - 1; i > max / 3; i--) {
      if (rest[i] === "," || rest[i] === ";" || rest[i] === ":") {
        cut = i + 1;
        break;
      }
    }
    if (cut < 0) cut = max;
    out.push(rest.slice(0, cut).join("").trim());
    rest = rest.slice(cut);
  }
  if (rest.length) out.push(rest.join("").trim());
  return out.filter(Boolean);
}

export function cpLen(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}
