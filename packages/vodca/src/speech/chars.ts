/** A rendered code point and the item code point it came from, or -1 when it has no source (separator, normalized). */
export interface MappedChar {
  ch: string;
  src: number;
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
      out.push({ ch: " ", src: c.src });
    } else out.push(c);
  }
  while (out.length && out.at(-1)?.ch === " ") out.pop();
  return out;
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
