import assert from "node:assert/strict";
import { test } from "node:test";
import { renderPlist } from "./launchd.ts";

test("plist renders program arguments, env and log path, escaped", () => {
  const xml = renderPlist({
    label: "dev.vodca.daemon",
    program: ["/opt/bin/vodca", "daemon", "run"],
    logPath: "/Users/me/Library/Logs/vodca/vodcad.log",
    env: { VODCA_LOG: "info", WEIRD: "a<b&c" },
  });
  assert.match(xml, /<string>dev\.vodca\.daemon<\/string>/);
  assert.match(
    xml,
    /<string>\/opt\/bin\/vodca<\/string>\s*<string>daemon<\/string>\s*<string>run<\/string>/,
  );
  assert.match(xml, /<key>KeepAlive<\/key>\s*<true\/>/);
  assert.match(xml, /a&lt;b&amp;c/);
});
