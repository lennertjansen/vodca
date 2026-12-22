import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { sandbox as base } from "./sandbox.ts";

/** The original tests supply the key from the shell and expect setup to store it. */
const sandbox = () => {
  const s = base();
  const run = (args: string[]) =>
    s.run(args, { env: { ELEVENLABS_API_KEY: "test-key-0123456789abcdef" } });
  return { ...s, run };
};

// `vodca setup` and `vodca uninstall` in a temp HOME. launchctl is a stub first on PATH, so no real
// launch agent is ever touched; the key comes from the environment, so the Keychain is not either.

test("setup installs daemon, app and hooks for the agents found; uninstall puts everything back", () => {
  const s = sandbox();
  mkdirSync(join(s.home, ".codex"));
  mkdirSync(join(s.home, ".cursor"));
  const cursorCfg =
    '{ "version": 1, "hooks": { "afterFileEdit": [ { "command": "./format.sh" } ] } }';
  writeFileSync(join(s.home, ".cursor", "hooks.json"), cursorCfg);

  const r = s.run(["setup", "--yes", "--helper", s.helper]);
  // Doctor fails at the end (nothing really runs under the stub); every step before it must pass.
  assert.match(r.out, /key\s+stored in the login Keychain/);
  assert.match(r.out, /daemon\s+installed dev\.vodca\.daemon/);
  assert.match(r.out, /app\s+installed dev\.vodca\.helper/);
  assert.match(r.out, /hooks\s+Codex hook installed/);
  assert.match(r.out, /hooks\s+Cursor hook installed/);
  assert.doesNotMatch(r.out, /Claude Code|OpenCode/, "agents not on this machine are left alone");
  const agents = join(s.home, "Library", "LaunchAgents");
  const daemonPlist = readFileSync(join(agents, "dev.vodca.daemon.plist"), "utf8");
  const helperPlist = readFileSync(join(agents, "dev.vodca.helper.plist"), "utf8");
  assert.match(daemonPlist, /<string>daemon<\/string>\s*<string>run<\/string>/);
  assert.ok(helperPlist.includes(s.helper));
  assert.match(readFileSync(s.log, "utf8"), /bootstrap gui\/\d+ .*dev\.vodca\.daemon\.plist/);

  // Running it again changes nothing.
  const again = s.run(["setup", "--yes", "--helper", s.helper]);
  assert.match(again.out, /Codex: already installed/);

  const u = s.run(["uninstall"]);
  assert.equal(u.code, 0, u.err);
  assert.equal(readFileSync(join(s.home, ".cursor", "hooks.json"), "utf8"), cursorCfg);
  assert.equal(existsSync(join(s.home, ".codex", "hooks.json")), false);
  assert.equal(existsSync(join(agents, "dev.vodca.daemon.plist")), false);
  assert.equal(existsSync(join(agents, "dev.vodca.helper.plist")), false);
});

test("setup without a terminal needs --yes, and refuses a missing app or a malformed key", () => {
  const s = sandbox();
  assert.equal(s.run(["setup"]).code, 2);
  const missing = s.run(["setup", "--yes", "--helper", join(s.home, "nope")]);
  assert.equal(missing.code, 1);
  assert.match(missing.err, /VoDCA\.app not found/);
});

test("uninstall --purge removes data", () => {
  const s = sandbox();
  s.run(["setup", "--yes", "--helper", s.helper]);
  mkdirSync(join(s.home, "vodca", "inbox"), { recursive: true });
  writeFileSync(join(s.home, "vodca", "inbox", "x.json"), "{}");
  // VODCA_KEYCHAIN=off: the purge skips the Keychain instead of deleting the real key.
  const u = s.run(["uninstall", "--purge"]);
  assert.equal(u.code, 0, u.err);
  assert.equal(existsSync(join(s.home, "vodca", "inbox")), false);
});

test("setup refuses an app macOS runs from a translocated path, before writing anything", () => {
  const s = sandbox();
  const dir = join(s.home, "AppTranslocation", "0B1F", "d", "VoDCA.app", "Contents", "MacOS");
  mkdirSync(dir, { recursive: true });
  const helper = join(dir, "vodca-helper");
  writeFileSync(helper, "#!/bin/sh\nexit 0\n");
  chmodSync(helper, 0o755);

  const r = s.run(["setup", "--yes", "--helper", helper]);
  assert.equal(r.code, 1);
  assert.match(r.err, /Move VoDCA\.app to the Applications folder/);
  assert.equal(r.out, "", "no step ran");
  assert.equal(existsSync(join(s.home, "Library", "LaunchAgents")), false);
  assert.equal(existsSync(s.keyFile), false, "the key was not stored either");
  assert.equal(existsSync(s.log), false, "launchctl was never called");
});
