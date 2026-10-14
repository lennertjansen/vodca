const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });

/** Code point index where the sentence containing code point `cp` starts. */
export function sentenceStartAt(text: string, cp: number): number {
  let cpIndex = 0;
  let utf16 = 0;
  const cpOf = new Map<number, number>();
  for (const ch of text) {
    cpOf.set(utf16, cpIndex);
    utf16 += ch.length;
    cpIndex++;
  }
  cpOf.set(utf16, cpIndex);
  let start = 0;
  for (const { index } of segmenter.segment(text)) {
    const at = cpOf.get(index) ?? 0;
    if (at > cp) break;
    start = at;
  }
  return start;
}
