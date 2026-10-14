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

test("stop unloads a KeepAlive agent so it stays down, start loads it again, logs are private", async (t) => {
  const { mkdtempSync, rmSync, statSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { installAgent, isLoaded, startAgent, stopAgent, uninstallAgent } = await import(
    "./launchd.ts"
  );
  const home = mkdtempSync(join(tmpdir(), "vodca-launchd-"));
  const label = `dev.vodca.test.${process.pid}.${Date.now()}`;
  const logPath = join(home, "logs", "agent.log");
  try {
    const r = installAgent({ label, program: ["/bin/sleep", "600"], logPath }, home);
    if (!r.ok) {
      t.skip("no launchd gui domain here");
      return;
    }
    assert.equal(statSync(join(home, "logs")).mode & 0o777, 0o700);
    assert.equal(statSync(logPath).mode & 0o777, 0o600);
    assert.equal(isLoaded(label), true);
    assert.equal(stopAgent(label).ok, true);
    assert.equal(isLoaded(label), false, "unloaded, KeepAlive cannot respawn it");
    assert.equal(startAgent(label, home).ok, true);
    assert.equal(isLoaded(label), true);
  } finally {
    uninstallAgent(label, home);
    rmSync(home, { recursive: true, force: true });
  }
});

test("plist root is read back: default root is empty, VODCA_HOME is the path", async () => {
  const { mkdtempSync, rmSync, writeFileSync, mkdirSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { plistPath, readPlistRoot, renderPlist } = await import("./launchd.ts");
  const home = mkdtempSync(join(tmpdir(), "vodca-plist-"));
  try {
    mkdirSync(join(home, "Library", "LaunchAgents"), { recursive: true });
    writeFileSync(
      plistPath("a", home),
      renderPlist({ label: "a", program: ["/x"], logPath: "/l" }),
    );
    writeFileSync(
      plistPath("b", home),
      renderPlist({
        label: "b",
        program: ["/x"],
        logPath: "/l",
        env: { VODCA_HOME: "/tmp/root b" },
      }),
    );
    assert.equal(readPlistRoot("a", home), "");
    assert.equal(readPlistRoot("b", home), "/tmp/root b");
    assert.equal(readPlistRoot("c", home), null);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
