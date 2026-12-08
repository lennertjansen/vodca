import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..", "..", "..");

function generate(): string {
  const out = join(mkdtempSync(join(tmpdir(), "vodca-notices-")), "notices.md");
  const r = spawnSync(process.execPath, [join(root, "packaging", "notices.mjs"), "--out", out], {
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  return readFileSync(out, "utf8");
}

test("THIRD_PARTY_NOTICES.md matches what is installed (node packaging/notices.mjs)", () => {
  assert.equal(
    readFileSync(join(root, "THIRD_PARTY_NOTICES.md"), "utf8"),
    generate(),
    "stale: a dependency, Bun or the vendored code changed, run node packaging/notices.mjs",
  );
});

test("the notices cover direct and transitive dependencies, the vendored code and Bun", () => {
  const notices = generate();
  const version = (path: string) => JSON.parse(readFileSync(join(root, path), "utf8")).version;
  const zod = version("packages/client/node_modules/zod/package.json");
  const bun = version("node_modules/bun/package.json");
  for (const heading of [
    `### zod ${zod}`,
    "### micromark-util-symbol ",
    "### Signalsmith Stretch ",
    "### Signalsmith Linear ",
    `### Bun ${bun}`,
  ])
    assert.ok(notices.includes(heading), heading);
  assert.match(notices, /JavaScriptCore and WebKit \(WebCore\) \| LGPL-2/);
  // Everything Bun's LICENSE.md lists for macOS is in the table: 26 rows under the two header rows.
  assert.match(notices, /\| uucode \| MIT \|/);
  assert.match(notices, /\| LLVM libc\+\+abi [^|]+\| Apache-2\.0 with LLVM exception \|/);
  assert.equal(notices.split("\n## ")[1]?.match(/^\| /gm)?.length, 28);
  assert.match(notices, /oven-sh\/bun\/blob\/bun-v[\d.]+\/LICENSE\.md/);
  // Every section carries a license text, and nothing of my own is listed as third party.
  const sections = notices.split("\n### ").slice(1);
  for (const s of sections.filter((s) => !s.startsWith("Bun ")))
    assert.match(s, /```text\n[\s\S]{200,}```/, s.slice(0, 60));
  assert.doesNotMatch(notices, /### vodca/);
});
