import { append, inserted, type MappedChar, origin, rewrite, toText } from "./chars.ts";

const URL_RE = /\bhttps?:\/\/[^\s<>()[\]`'"]+/gi;
/** A parenthetical holding nothing but a URL, with the space before it. */
const URL_ONLY_PAREN = /\s*\(\s*https?:\/\/[^\s<>()[\]`'"]+\s*\)/gi;
/** Host as written: after the scheme and any user info, up to the port, path, query or fragment. */
const AUTHORITY = /^https?:\/\/(?:[^@/?#]*@)?(?:www\.)?(\[[^\]]*\]|[^:/?#]+)/i;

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
    // The host as written, not `url.hostname`, which is lower-cased and punycode (review 08).
    const auth = AUTHORITY.exec(raw);
    const host = auth?.[1];
    if (!auth || !host) return null;
    const out = slice(m.index + auth[0].length - host.length, m.index + auth[0].length);
    if (url.port) {
      const portAt = raw.indexOf(`:${url.port}`, auth[0].length);
      append(out, inserted(" port ", at));
      append(
        out,
        portAt < 0
          ? inserted(url.port, at)
          : slice(m.index + portAt + 1, m.index + portAt + 1 + url.port.length),
      );
    }
    // Keep trailing sentence punctuation that the URL pattern swallowed.
    return append(out, slice(m.index + raw.length, m.index + m[0].length));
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
  return append(
    slice(m.index + from, m.index + trimmed.length),
    slice(m.index + raw.length, m.index + m[0].length),
  );
}

/**
 * Inline code (spec 04): a URL speaks its host, a path its basename, any other slash becomes a
 * space (`origin/main`), identifiers split into words, call parens drop.
 */
export function speakInlineCode(chars: MappedChar[]): MappedChar[] {
  let out = speakUrls(chars);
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
    // A lone slash is an operator (`a / b`), not a path.
    if (parts.length === 0) return null;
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
    if (breaks.has(i)) append(result, inserted(" ", origin(c)));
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
      append(out, word ? inserted(word, at) : slice(i, i + ch.length));
      append(out, inserted(" ", at));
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
  [/⋮/g, " menu "],
];

const SPACED_GT = /(?<=[^\s\d])\s+>\s+(?=[^\s\d])/g;
/** A spaced slash between alternatives: `⌃⌥⌘↑ / ⌃⌥⌘↓`. */
const SPACED_SLASH = /(?<=\S)\s+\/\s+(?=\S)/g;
/** Two `>` in one clause at most this many UTF-16 units apart make a menu path. */
const MENU_GAP = 80;

const inCode = (cs: MappedChar[]) => cs.some((c) => c.code !== undefined);

/**
 * Menu paths (`⋮ > Cast, save and share > Install`, `Settings > Privacy > Accessibility`) read as
 * a list. Only with evidence: a `⋮` before it, or another spaced `>` in the same clause. A lone
 * `attempts > limit` stays a comparison, and nothing inside inline code is touched (review 08).
 */
export function speakMenus(chars: MappedChar[]): MappedChar[] {
  const text = toText(chars);
  const hits: number[] = [];
  SPACED_GT.lastIndex = 0;
  for (let m = SPACED_GT.exec(text); m; m = SPACED_GT.exec(text)) hits.push(m.index);
  const menu = new Set<number>();
  hits.forEach((h, i) => {
    const near = (o: number | undefined) =>
      o !== undefined &&
      Math.abs(o - h) <= MENU_GAP &&
      !/[.!?\n]/.test(text.slice(Math.min(o, h), Math.max(o, h)));
    if (/⋮\s*$/.test(text.slice(0, h)) || near(hits[i - 1]) || near(hits[i + 1])) menu.add(h);
  });
  return rewrite(chars, SPACED_GT, ({ m, slice, at }) => {
    if (!menu.has(m.index) || inCode(slice(Math.max(0, m.index - 1), m.index + m[0].length + 1)))
      return null;
    return inserted(", ", at);
  });
}

/** Agent-specific symbols to words. Whitespace is collapsed afterwards. */
export function speakSymbols(chars: MappedChar[]): MappedChar[] {
  let out = speakMenus(speakChords(chars));
  for (const [re, word] of SYMBOLS) out = rewrite(out, re, ({ at }) => inserted(word, at));
  // After chords, so their padding counts as the spaces around the slash.
  return rewrite(out, SPACED_SLASH, ({ m, slice, at }) =>
    inCode(slice(m.index, m.index + m[0].length)) ? null : inserted(" or ", at),
  );
}
