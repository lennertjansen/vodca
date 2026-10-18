/** A rendered code point and the item code point it came from, or -1 when it has no source (separator, normalized). */
export interface MappedChar {
  ch: string;
  src: number;
  /** For inserted text (src -1): the item code point it stands for. Bounds source ranges, never a span. */
  at?: number;
  /** Set on code points of one inline code span (same number per span) until its rules have run. */
  code?: number;
}

export interface Span {
  /** Start in the rendered text, code points. */
  text_start: number;
  /** Start in the original item text, code points. */
  src_start: number;
  length: number;
}

export function toText(chars: MappedChar[]): string {
  return chars.map((c) => c.ch).join("");
}

/** Item code point a rendered code point accounts for, or -1. */
export function origin(c: MappedChar): number {
  return c.src >= 0 ? c.src : (c.at ?? -1);
}

/** Appends without spreading into call arguments, which overflows the stack on large input. */
export function append(out: MappedChar[], items: readonly MappedChar[]): MappedChar[] {
  for (const c of items) out.push(c);
  return out;
}

/** Text with no source of its own, standing in for item code point `at` (-1 when unknown). */
export function inserted(text: string, at: number): MappedChar[] {
  return [...text].map((ch) => (at >= 0 ? { ch, src: -1, at } : { ch, src: -1 }));
}

/** Context handed to a rewrite: the match, and a way to copy mapped code points by UTF-16 offset. */
export interface Match {
  m: RegExpExecArray;
  /** Mapped code points of the text between absolute UTF-16 offsets. */
  slice: (from: number, to: number) => MappedChar[];
  /** Source position of the match, for inserted text. */
  at: number;
}

/**
 * Replace every match of a global regex. `fn` returns the replacement code points, or null to keep
 * the match. Copying through `slice` keeps the mapping; anything else is inserted.
 */
export function rewrite(
  chars: MappedChar[],
  re: RegExp,
  fn: (x: Match) => MappedChar[] | null,
): MappedChar[] {
  if (!re.global) throw new Error("rewrite needs a global regex");
  const text = toText(chars);
  const cpAt = utf16ToCp(text);
  const slice = (from: number, to: number) => chars.slice(cpAt[from], cpAt[to]);
  const out: MappedChar[] = [];
  let last = 0;
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    const start = m.index;
    const end = start + m[0].length;
    const first =
      slice(start, end)
        .map(origin)
        .find((o) => o >= 0) ?? -1;
    const rep = fn({ m, slice, at: first });
    if (rep === null) continue;
    append(append(out, slice(last, start)), rep);
    last = end;
  }
  return append(out, slice(last, text.length));
}

/** Code point index for every UTF-16 offset of `s`, including its end. */
export function utf16ToCp(s: string): number[] {
  const table: number[] = [];
  let cp = 0;
  for (const ch of s) {
    for (let k = 0; k < ch.length; k++) table.push(cp);
    cp++;
  }
  table.push(cp);
  return table;
}

/** Runs where rendered and source code points advance together. */
export function toSpans(chars: MappedChar[]): Span[] {
  const spans: Span[] = [];
  let cur: Span | null = null;
  chars.forEach((c, i) => {
    if (c.src < 0) {
      cur = null;
      return;
    }
    if (cur && cur.src_start + cur.length === c.src && cur.text_start + cur.length === i) {
      cur.length++;
      return;
    }
    cur = { text_start: i, src_start: c.src, length: 1 };
    spans.push(cur);
  });
  return spans;
}

/** Collapse whitespace runs to one space (keeping the first one's source) and trim both ends. */
export function normalizeWhitespace(chars: MappedChar[]): MappedChar[] {
  const out: MappedChar[] = [];
  for (const c of chars) {
    const ws = /\s/.test(c.ch);
    if (ws) {
      if (out.length === 0 || out.at(-1)?.ch === " ") continue;
      out.push(c.ch === " " ? c : { ...c, ch: " " });
    } else out.push(c);
  }
  while (out.length && out.at(-1)?.ch === " ") out.pop();
  // An inserted space never sits just inside brackets or before punctuation: "(→ 1)" reads "(to 1)".
  return out.filter((c, i) => {
    if (c.ch !== " " || c.src >= 0) return true;
    const next = out[i + 1]?.ch ?? "";
    const punct = /[)\],;:!?]/.test(next) || (next === "." && /^\s?$/.test(out[i + 2]?.ch ?? ""));
    return !/[([]/.test(out[i - 1]?.ch ?? "") && !punct;
  });
}

/** Item code point for a rendered code point: inside a span exact, otherwise the nearest preceding span's end. */
export function sourceOf(spans: Span[], cp: number, fallback: number): number {
  let best = fallback;
  for (const s of spans) {
    if (cp >= s.text_start && cp < s.text_start + s.length)
      return s.src_start + (cp - s.text_start);
    if (s.text_start + s.length <= cp) best = s.src_start + s.length;
  }
  return best;
}

/** Rendered code point for an item code point: first span reaching it, or the start of the next span after it. */
export function renderedOf(spans: Span[], src: number): number {
  for (const s of spans) {
    if (src < s.src_start) return s.text_start;
    if (src < s.src_start + s.length) return s.text_start + (src - s.src_start);
  }
  const last = spans.at(-1);
  return last ? last.text_start + last.length : 0;
}
