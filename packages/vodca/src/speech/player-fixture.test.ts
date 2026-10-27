import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { renderedOf } from "./chars.ts";
import { buildScript, itemOffset } from "./script.ts";

// The player in the helper maps a position (segment, item offset) to a code point of the segment's
// text, to highlight what is being said. This fixture pins that mapping for the Swift port.
// Regenerate with VODCA_UPDATE_FIXTURES=1.
const file = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "..",
  "fixtures",
  "player",
  "mapping.json",
);

const SOURCE = [
  "## Done 🎉",
  "",
  "I moved `parseHttpRequest` into [the parser](https://example.com/p) and added two tests.",
  "",
  "```ts",
  "const skipped = true;",
  "```",
  "",
  "Next: wire it into the daemon. Then **ship** it, 👍 tonight.",
].join("\n");

function build() {
  const script = buildScript(SOURCE);
  const cases: { segment: number; offset_cp: number; text_cp: number }[] = [];
  for (const seg of script.segments) {
    const len = [...seg.text].length;
    for (let cp = 0; cp < len; cp += 3) {
      const offset = itemOffset(seg, cp);
      cases.push({ segment: seg.index, offset_cp: offset, text_cp: renderedOf(seg.spans, offset) });
    }
  }
  return { source: SOURCE, segments: script.segments, cases };
}

test("player mapping fixture matches the renderer", () => {
  const fresh = `${JSON.stringify(build(), null, 2)}\n`;
  if (process.env["VODCA_UPDATE_FIXTURES"] || !existsSync(file)) writeFileSync(file, fresh);
  assert.equal(readFileSync(file, "utf8"), fresh);
});
