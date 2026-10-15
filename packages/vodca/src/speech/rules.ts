import { inserted, type MappedChar, origin, rewrite, toText } from "./chars.ts";
import { redact } from "./redact.ts";

const URL_RE = /\bhttps?:\/\/[^\s<>()[\]`'"]+/g;
/** A parenthetical holding nothing but a URL, with the space before it. */
const URL_ONLY_PAREN = /\s*\(\s*https?:\/\/[^\s<>()[\]`'"]+\s*\)/g;

/** URLs: speak the host, plus the port when there is one. A URL alone in parentheses is dropped. */
export function speakUrls(chars: MappedChar[]): MappedChar[] {
  const dropped = rewrite(chars, URL_ONLY_PAREN, () => []);
  return rewrite(dropped, URL_RE, ({ m, slice, at }) => {
    const raw = m[0].replace(/[.,;:!?]+$/, "");
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return null;
    }
    const host = url.hostname.replace(/^www\./, "");
    const hostAt = m[0].indexOf(host);
    if (!host || hostAt < 0) return null;
    const out = slice(m.index + hostAt, m.index + hostAt + host.length);
    if (url.port) {
      const portAt = m[0].indexOf(`:${url.port}`, hostAt);
      out.push(...inserted(" port ", at));
      out.push(
        ...(portAt < 0
          ? inserted(url.port, at)
          : slice(m.index + portAt + 1, m.index + portAt + 1 + url.port.length)),
      );
    }
    // Keep trailing sentence punctuation that the URL pattern swallowed.
    out.push(...slice(m.index + raw.length, m.index + m[0].length));
    return out;
  });
}

const PROSE_PATH = /(?<![\w/:.~@#-])(?:~|\.{1,2})?\/?(?:[\w@.+-]+\/)+[\w@.+-]*/g;
const EXTENSION = /\.[A-Za-z][A-Za-z0-9]{0,7}$/;

/**
 * Paths in prose: speak the basename. Only unmistakable paths count: a `~/`, `./`, `../` or `/`
 * start, two or more slashes, or a file extension. `and/or`, dates and fractions stay.
 */
export function speakProsePaths(chars: MappedChar[]): MappedChar[] {
  return rewrite(chars, PROSE_PATH, ({ m, slice }) => {
    const raw = m[0].replace(/\.+$/, "");
    const parts = raw.split("/").filter((p) => p && p !== "~" && p !== "." && p !== "..");
    if (parts.length === 0 || parts.every((p) => /^[\d.]+$/.test(p))) return null;
    const anchored = /^(?:~|\.{1,2})?\//.test(raw);
    const slashes = raw.split("/").length - 1;
    const base = parts.at(-1) ?? "";
    if (!anchored && slashes < 2 && !(EXTENSION.test(base) && !raw.endsWith("/"))) return null;
    return basename(m, raw, slice);
  });
}

function basename(
  m: RegExpExecArray,
  raw: string,
  slice: (a: number, b: number) => MappedChar[],
): MappedChar[] {
  const trimmed = raw.replace(/\/+$/, "");
  const from = trimmed.lastIndexOf("/") + 1;
  return [
    ...slice(m.index + from, m.index + trimmed.length),
    ...slice(m.index + raw.length, m.index + m[0].length),
  ];
}

/**
 * Inline code (spec 04): a URL speaks its host, a path its basename, any other slash becomes a
 * space (`origin/main`), identifiers split into words, call parens drop.
 */
export function speakInlineCode(chars: MappedChar[], redactKeys = true): MappedChar[] {
  let out = redactKeys ? redact(chars) : chars;
  out = speakUrls(out);
  // A code span that is one anchored path may contain spaces (`~/Library/Application Support/x`).
  out = rewrite(out, /^(?:~|\.{1,2})?\/[^\n]*$/g, ({ m, slice }) => {
    const raw = m[0].replace(/\/+$/, "");
    if (!/\s/.test(raw) || /\s/.test(raw.slice(raw.lastIndexOf("/"))) || /\s-/.test(raw))
      return null;
    return basename(m, m[0], slice);
  });
  out = rewrite(out, /[\w~.@+-]*\/[\w~.@+/-]*/g, ({ m, slice, at }) => {
    const raw = m[0];
    const parts = raw.split("/").filter((p) => p && p !== "~" && p !== "." && p !== "..");
    if (parts.length === 0) return [];
    const anchored = /^(?:~|\.{1,2})?\//.test(raw);
    const slashes = raw.split("/").length - 1;
    const base = parts.at(-1) ?? "";
    if (anchored || slashes >= 2 || raw.endsWith("/") || EXTENSION.test(base))
      return basename(m, raw, slice);
    return rewrite(slice(m.index, m.index + raw.length), /\//g, () => inserted(" ", at));
  });
  out = rewrite(out, /\(\)/g, () => []);
  return splitIdentifiers(out);
}

/** camelCase, PascalCase, snake_case and kebab-case into words. Letters keep their mapping. */
export function splitIdentifiers(chars: MappedChar[]): MappedChar[] {
  // Separators between word characters become spaces; leading and trailing underscores drop.
  let out = rewrite(chars, /(?<=[A-Za-z0-9])[_-]+(?=[A-Za-z0-9])/g, ({ at }) => inserted(" ", at));
  out = rewrite(out, /(?<![A-Za-z0-9])_+|_+(?![A-Za-z0-9])/g, () => []);
  // lower|Upper and UPPER|Upperlower boundaries.
  const cps = [...toText(out)];
  const breaks = new Set<number>();
  for (let cp = 0; cp < cps.length - 1; cp++) {
    const a = cps[cp] ?? "";
    const b = cps[cp + 1] ?? "";
    const c = cps[cp + 2] ?? "";
    if (/[a-z]/.test(a) && /[A-Z]/.test(b)) breaks.add(cp + 1);
    else if (/[A-Z]/.test(a) && /[A-Z]/.test(b) && /[a-z]/.test(c)) breaks.add(cp + 1);
  }
  if (breaks.size === 0) return out;
  const result: MappedChar[] = [];
  out.forEach((c, i) => {
    if (breaks.has(i)) result.push(...inserted(" ", origin(c)));
    result.push(c);
  });
  return result;
}

const MODIFIERS: Record<string, string> = {
  "⌃": "control",
  "⌥": "option",
  "⇧": "shift",
  "⌘": "command",
};
const KEYS: Record<string, string> = {
  "←": "left",
  "→": "right",
  "↑": "up",
  "↓": "down",
  "↵": "return",
  "⏎": "return",
  "⎋": "escape",
  "⌫": "delete",
  ".": "period",
  ",": "comma",
  "/": "slash",
};
/** A run of modifier glyphs and the key it modifies: `⌃⌥⌘→` is a chord, not "to". */
const CHORD =
  /[⌃⌥⇧⌘]+(?:[←→↑↓](?:\/[←→↑↓])*|[↵⏎⎋⌫]|[.,/](?=$|[\s|,.;:)])|[A-Za-z0-9](?![A-Za-z0-9]))?/g;

/** Key chords as words, separated by spaces so each modifier is its own word. */
export function speakChords(chars: MappedChar[]): MappedChar[] {
  return rewrite(chars, CHORD, ({ m, slice, at }) => {
    const out: MappedChar[] = inserted(" ", at);
    let i = m.index;
    for (const ch of m[0]) {
      // `←/→` after a chord is a choice of keys, not a path.
      const word =
        ch === "/" && i > m.index && /[←→↑↓]/.test(m[0]) ? "or" : (MODIFIERS[ch] ?? KEYS[ch]);
      // Letter and digit keys keep their mapping; glyphs become words.
      out.push(...(word ? inserted(word, at) : slice(i, i + ch.length)), ...inserted(" ", at));
      i += ch.length;
    }
    return out;
  });
}

const SYMBOLS: [RegExp, string][] = [
  [/->|→|⟶/g, " to "],
  [/=>|⇒/g, " gives "],
  [/&&/g, " and "],
  [/\|\|/g, " or "],
  [/(?:~|≈)(?=\s?\$?\d)/g, " about "],
  [/≤/g, " at most "],
  [/≥/g, " at least "],
  [/[↵⏎]/g, " return "],
  [/⎋/g, " escape "],
  [/⌫/g, " delete "],
  [/(?<=#\d+)-(?=\d)/g, " to "],
  // Menu paths: `⋮ > Cast, save and share > Install` reads as a list of steps.
  [/⋮/g, " menu "],
  [/(?<=[^\s\d])\s+>\s+(?=[^\s\d])/g, ", "],
  // A spaced slash between alternatives: `⌃⌥⌘↑ / ⌃⌥⌘↓`.
  [/(?<=\S) \/ (?=\S)/g, " or "],
];

/** Agent-specific symbols to words. Whitespace is collapsed afterwards. */
export function speakSymbols(chars: MappedChar[]): MappedChar[] {
  let out = speakChords(chars);
  for (const [re, word] of SYMBOLS) out = rewrite(out, re, ({ at }) => inserted(word, at));
  return out;
}
