import { type MappedChar, origin, type Span, toSpans, toText } from "./chars.ts";
import type { Block } from "./render.ts";

export interface Segment {
  index: number;
  text: string;
  src_start: number;
  src_end: number;
  spans: Span[];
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
  const groups: { parts: MappedChar[][]; len: number; hard: boolean }[] = [];
  let cur: { parts: MappedChar[][]; len: number; hard: boolean } | null = null;
  let nextHard = false;

  const flush = () => {
    if (cur) groups.push(cur);
    cur = null;
  };

  for (const block of blocks) {
    if (block.heading) {
      flush();
      nextHard = true;
    }
    for (const s of sentenceChars(block.chars)) {
      for (const piece of splitLong(s, max)) {
        if (cur && cur.len + 1 + piece.length > max) flush();
        if (cur && cur.len >= target) flush();
        if (!cur) {
          cur = { parts: [], len: 0, hard: nextHard };
          nextHard = false;
        }
        cur.len += (cur.parts.length ? 1 : 0) + piece.length;
        cur.parts.push(piece);
      }
    }
    if (block.heading) {
      flush();
      nextHard = true;
    }
  }
  flush();

  // A short trailing fragment joins its predecessor when that keeps the max and no heading separates them.
  for (let i = groups.length - 1; i > 0; i--) {
    const a = groups[i - 1];
    const b = groups[i];
    if (a && b && !b.hard && !a.hard && b.len < min && a.len + 1 + b.len <= max) {
      a.parts.push(...b.parts);
      a.len += 1 + b.len;
      groups.splice(i, 1);
    }
  }

  return groups.map((g, index) => {
    const chars: MappedChar[] = [];
    g.parts.forEach((p, i) => {
      if (i > 0) chars.push({ ch: " ", src: -1 });
      chars.push(...p);
    });
    const srcs = chars.map(origin).filter((s) => s >= 0);
    return {
      index,
      text: toText(chars),
      src_start: srcs.length ? Math.min(...srcs) : 0,
      src_end: srcs.length ? Math.max(...srcs) + 1 : 0,
      spans: toSpans(chars),
    };
  });
}

const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });

/** Sentences of a mapped block, trimmed, mapping kept. */
export function sentenceChars(chars: MappedChar[]): MappedChar[][] {
  const text = toText(chars);
  // Intl.Segmenter indexes UTF-16; build a UTF-16 to code point table for this block.
  const cpAt: number[] = [];
  let cp = 0;
  for (const ch of text) {
    for (let k = 0; k < ch.length; k++) cpAt.push(cp);
    cp++;
  }
  cpAt.push(cp);
  const out: MappedChar[][] = [];
  for (const { index, segment: s } of segmenter.segment(text)) {
    const from = cpAt[index] ?? 0;
    const to = cpAt[index + s.length] ?? cp;
    let piece = chars.slice(from, to);
    while (piece.length && /\s/.test(piece[0]?.ch ?? "")) piece = piece.slice(1);
    while (piece.length && /\s/.test(piece.at(-1)?.ch ?? "")) piece = piece.slice(0, -1);
    if (piece.length) out.push(piece);
  }
  return out;
}

export function sentences(text: string): string[] {
  return sentenceChars([...text].map((ch) => ({ ch, src: -1 }))).map(toText);
}

function splitLong(sentence: MappedChar[], max: number): MappedChar[][] {
  if (sentence.length <= max) return [sentence];
  const out: MappedChar[][] = [];
  let rest = sentence;
  while (rest.length > max) {
    let cut = -1;
    for (let i = max - 1; i > max / 3; i--) {
      const ch = rest[i]?.ch;
      if (ch === "," || ch === ";" || ch === ":") {
        cut = i + 1;
        break;
      }
    }
    if (cut < 0) cut = max;
    out.push(trim(rest.slice(0, cut)));
    rest = trim(rest.slice(cut));
  }
  if (rest.length) out.push(rest);
  return out.filter((p) => p.length > 0);
}

function trim(p: MappedChar[]): MappedChar[] {
  let s = p;
  while (s.length && /\s/.test(s[0]?.ch ?? "")) s = s.slice(1);
  while (s.length && /\s/.test(s.at(-1)?.ch ?? "")) s = s.slice(0, -1);
  return s;
}

export function cpLen(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}
