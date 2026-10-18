import { inserted, type MappedChar, rewrite } from "./chars.ts";

const ONES = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES: [bigint, string][] = [
  [1_000_000_000_000n, "trillion"],
  [1_000_000_000n, "billion"],
  [1_000_000n, "million"],
  [1_000n, "thousand"],
];

/** English cardinal for a non-negative integer. Digit strings past the trillions are spelled out. */
export function cardinal(digits: string): string {
  const n = BigInt(digits);
  if (n >= 1_000_000_000_000_000n) return spellDigits(digits);
  return below(n);
}

function below(n: bigint): string {
  for (const [size, name] of SCALES) {
    if (n >= size) {
      const rest = n % size;
      return `${below(n / size)} ${name}${rest ? ` ${below(rest)}` : ""}`;
    }
  }
  const k = Number(n);
  if (k >= 100) {
    const rest = k % 100;
    return `${ONES[Math.floor(k / 100)]} hundred${rest ? ` ${below(BigInt(rest))}` : ""}`;
  }
  if (k >= 20) return `${TENS[Math.floor(k / 10)]}${k % 10 ? `-${ONES[k % 10]}` : ""}`;
  return ONES[k] ?? "";
}

export function spellDigits(digits: string): string {
  return [...digits].map((d) => ONES[Number(d)]).join(" ");
}

const ORDINAL_SUFFIX: Record<string, string> = {
  one: "first",
  two: "second",
  three: "third",
  five: "fifth",
  eight: "eighth",
  nine: "ninth",
  twelve: "twelfth",
};

export function ordinal(digits: string): string {
  const words = cardinal(digits);
  const m = /([a-z]+)$/.exec(words);
  if (!m?.[1]) return words;
  const lastWord = m[1];
  const head = words.slice(0, -lastWord.length);
  if (ORDINAL_SUFFIX[lastWord]) return head + ORDINAL_SUFFIX[lastWord];
  if (lastWord.endsWith("y")) return `${head}${lastWord.slice(0, -1)}ieth`;
  return `${words}th`;
}

/** Unit spoken after a number: [singular, plural]. */
const UNITS: Record<string, [string, string]> = {
  "%": ["percent", "percent"],
  x: ["times", "times"],
  ms: ["millisecond", "milliseconds"],
  s: ["second", "seconds"],
  sec: ["second", "seconds"],
  min: ["minute", "minutes"],
  h: ["hour", "hours"],
  KB: ["kilobyte", "kilobytes"],
  MB: ["megabyte", "megabytes"],
  GB: ["gigabyte", "gigabytes"],
  TB: ["terabyte", "terabytes"],
  Hz: ["hertz", "hertz"],
  kHz: ["kilohertz", "kilohertz"],
  k: ["thousand", "thousand"],
  M: ["million", "million"],
};

const NUMBER = new RegExp(
  [
    "(?<![\\w.\\-:/#]|\\d[.,])", // not inside a word, version, date, time, path or ref
    "(?<cur>\\$)?",
    "(?<int>\\d{1,3}(?:,\\d{3})+|\\d+)",
    "(?:\\.(?<frac>\\d+))?",
    "(?:(?<ord>st|nd|rd|th)\\b|(?<sp> ?)(?<unit>%|x\\b|ms\\b|sec\\b|s\\b|min\\b|h\\b|[KMGT]B\\b|k?Hz\\b|k\\b|M\\b))?",
    "(?![\\w\\-:/]|[.,]\\d)",
  ].join(""),
  "g",
);

/** Flash profile (spec 04): numbers, currency and units spelled out, since Flash does not normalize. */
export function expandNumbers(chars: MappedChar[]): MappedChar[] {
  return rewrite(chars, NUMBER, ({ m, at }) => {
    const g = m.groups ?? {};
    const int = (g["int"] ?? "").replace(/,/g, "");
    if (!int) return null;
    if (g["ord"]) {
      if (g["frac"] || g["cur"]) return null;
      return inserted(ordinal(int), at);
    }
    const frac = g["frac"] ?? "";
    const unit = g["unit"] ? UNITS[g["unit"]] : undefined;
    // Money with cents: "$2.50" is two dollars and fifty cents, "$1.00" one dollar.
    if (g["cur"] && frac.length === 2) {
      const dollars = `${cardinal(int)} ${int === "1" && !unit ? "dollar" : "dollars"}`;
      if (unit)
        return inserted(`${cardinal(int)} point ${spellDigits(frac)} ${unit[1]} dollars`, at);
      const cents = Number(frac);
      if (cents === 0) return inserted(dollars, at);
      return inserted(
        `${dollars} and ${cardinal(String(cents))} ${cents === 1 ? "cent" : "cents"}`,
        at,
      );
    }
    let words = cardinal(int);
    if (frac) words += ` point ${spellDigits(frac)}`;
    // Singular by value: 1, 1.0 and 1.00 all take "second".
    const one = Number(`${int}.${frac || "0"}`) === 1;
    if (unit) words += ` ${one ? unit[0] : unit[1]}`;
    if (g["cur"]) words += one && !unit ? " dollar" : " dollars";
    return inserted(words, at);
  });
}
