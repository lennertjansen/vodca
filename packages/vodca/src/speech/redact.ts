import { inserted, type MappedChar, origin, rewrite, utf16ToCp } from "./chars.ts";

/** Spec 04: known key shapes. Each must be specific enough never to eat ordinary prose. */
const KEY_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/,
  /sk-[A-Za-z0-9_-]{20,}/, // OpenAI, Anthropic (sk-ant-...)
  /sk_(?:live|test)_[A-Za-z0-9]{16,}/, // Stripe
  /sk_[a-f0-9]{40,}/, // ElevenLabs
  /gh[pousr]_[A-Za-z0-9]{30,}/,
  /github_pat_[A-Za-z0-9_]{40,}/,
  /(?:AKIA|ASIA)[0-9A-Z]{16}/,
  /xox[abposr]-[A-Za-z0-9-]{10,}/,
  /AIza[0-9A-Za-z_-]{35}/,
  /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, // JWT
];

/**
 * Only a letter or digit right before the prefix makes it part of another word (`task-...`).
 * Punctuation, `-` and `_` included, never protects a complete key (review 08).
 */
const KEYS = new RegExp(
  `(?<![A-Za-z0-9])(?:${KEY_PATTERNS.map((r) => r.source).join("|")})(?![A-Za-z0-9])`,
  "g",
);

export const REDACTED = "redacted key";

export function redact(chars: MappedChar[]): MappedChar[] {
  return rewrite(chars, KEYS, ({ at }) => inserted(REDACTED, at));
}

export function redactText(text: string): string {
  return text.replace(KEYS, REDACTED);
}

/** Markup that can sit inside a key without being part of it: `sk-ab`cd`ef`, `**sk-ab**cd`. */
const MARKUP = /[`*~]/;

/**
 * Code point ranges of keys in the item source, found before any markdown or block split, with
 * markup characters squeezed out so a key broken up by backticks or emphasis is still one key.
 */
export function secretRanges(source: string): [number, number][] {
  const cpAt = utf16ToCp(source);
  let squeezed = "";
  const back: number[] = []; // squeezed UTF-16 offset to source UTF-16 offset
  for (let i = 0; i < source.length; i++) {
    const ch = source[i] as string;
    if (MARKUP.test(ch)) continue;
    squeezed += ch;
    back.push(i);
  }
  back.push(source.length);
  const out: [number, number][] = [];
  KEYS.lastIndex = 0;
  for (let m = KEYS.exec(squeezed); m; m = KEYS.exec(squeezed)) {
    const from = back[m.index] ?? 0;
    const to = (back[m.index + m[0].length - 1] ?? source.length - 1) + 1;
    out.push([cpAt[from] ?? 0, cpAt[to] ?? 0]);
  }
  return out;
}

/**
 * Replaces code points that came from a secret source range with "redacted key", once per range
 * across all blocks (`emitted` carries that across calls). Unmapped code points between two of a
 * range's code points go with it, so a key split up by markup or inserted spaces still collapses.
 */
export function projectSecrets(
  chars: MappedChar[],
  ranges: [number, number][],
  emitted: Set<number>,
): MappedChar[] {
  if (ranges.length === 0) return chars;
  const rangeOf = (c: MappedChar): number => {
    const o = origin(c);
    if (o < 0) return -1;
    let lo = 0;
    let hi = ranges.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const [a, b] = ranges[mid] as [number, number];
      if (o < a) hi = mid - 1;
      else if (o >= b) lo = mid + 1;
      else return mid;
    }
    return -1;
  };
  const out: MappedChar[] = [];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i] as MappedChar;
    const k = rangeOf(c);
    if (k < 0) {
      out.push(c);
      continue;
    }
    let last = i;
    for (let j = i + 1; j < chars.length; j++) {
      const kj = rangeOf(chars[j] as MappedChar);
      if (kj === k) last = j;
      else if (origin(chars[j] as MappedChar) >= 0) break;
    }
    if (!emitted.has(k)) {
      emitted.add(k);
      for (const r of inserted(REDACTED, ranges[k]?.[0] ?? -1)) out.push(r);
    }
    i = last;
  }
  return out;
}
