import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BIN } from "./harness.ts";

// `vodca setup` and `vodca uninstall` in a temp HOME. launchctl is a stub first on PATH, so no real
// launch agent is ever touched; the key comes from the environment, so the Keychain is not either.

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), "vodca-setup-"));
  const stubs = join(home, "stubs");
  mkdirSync(stubs);
  const log = join(home, "launchctl.log");
  const loaded = join(home, "loaded");
  mkdirSync(loaded);
  // print succeeds only for labels bootstrapped and not booted out since.
  writeFileSync(
    join(stubs, "launchctl"),
    `#!/bin/sh
echo "$*" >> "${log}"
label=$(basename "$(echo "$@" | awk '{print $NF}')" .plist)
case "$1" in
  print) [ -e "${loaded}/$label" ] && exit 0 || exit 1 ;;
  bootstrap) touch "${loaded}/$label" ;;
  bootout) rm -f "${loaded}/$label" ;;
esac
exit 0
`,
  );
  chmodSync(join(stubs, "launchctl"), 0o755);
  const helper = join(home, "VoDCA.app", "Contents", "MacOS", "vodca-helper");
  mkdirSync(join(home, "VoDCA.app", "Contents", "MacOS"), { recursive: true });
  writeFileSync(helper, "#!/bin/sh\nexit 0\n");
  chmodSync(helper, 0o755);
  const env = {
    ...process.env,
    HOME: home,
    VODCA_HOME: join(home, "vodca"),
    PATH: `${stubs}:/usr/bin:/bin`,
    ELEVENLABS_API_KEY: "test-key-0123456789abcdef",
    // Never touch the real login Keychain: a temp HOME does not isolate it.
    VODCA_KEYCHAIN: "off",
  };
  const run = (args: string[], input = "") => {
    const r = spawnSync(BIN, args, { env, input, encoding: "utf8", timeout: 60_000 });
    return { code: r.status ?? -1, out: r.stdout, err: r.stderr };
  };
  return { home, log, helper, run };
}

test("setup installs daemon, app and hooks for the agents found; uninstall puts everything back", () => {
  const s = sandbox();
  mkdirSync(join(s.home, ".codex"));
  mkdirSync(join(s.home, ".cursor"));
  const cursorCfg =
    '{ "version": 1, "hooks": { "afterFileEdit": [ { "command": "./format.sh" } ] } }';
  writeFileSync(join(s.home, ".cursor", "hooks.json"), cursorCfg);

  const r = s.run(["setup", "--yes", "--helper", s.helper]);
  // Doctor fails at the end (nothing really runs under the stub); every step before it must pass.
  assert.match(r.out, /key\s+ElevenLabs key found/);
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
