import { utf16ToCp } from "./chars.ts";

const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });

/** Code point index where the sentence containing code point `cp` starts. */
export function sentenceStartAt(text: string, cp: number): number {
  const cpAt = utf16ToCp(text);
  let start = 0;
  for (const { index } of segmenter.segment(text)) {
    const at = cpAt[index] ?? 0;
    if (at > cp) break;
    start = at;
  }
  return start;
}
