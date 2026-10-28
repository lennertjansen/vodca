import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { type Stub, startStub } from "../packages/vodca/src/synth/stub-server.ts";
import { type Harness, startDaemon, waitFor } from "./harness.ts";
import { sandbox } from "./sandbox.ts";
import { connectTestSink, type TestSink } from "./test-sink.ts";

// Review 12 (PR #11) regressions. Stub launchctl and security: nothing real is touched.

const KEY = "test-key-0123456789abcdef";
const cleanups: (() => Promise<void>)[] = [];
after(async () => {
  for (const c of cleanups) await c();
});

test("1: a key only in the shell is stored, so a daemon with a clean environment can speak", async () => {
  const s = sandbox();
  const r = s.run(["setup", "--yes", "--helper", s.helper], { env: { ELEVENLABS_API_KEY: KEY } });
  assert.match(r.out, /key\s+stored in the login Keychain/);
  assert.equal(readFileSync(s.keyFile, "utf8").trim(), KEY);
  // The daemon launchd starts has no ELEVENLABS_API_KEY: it reads the (fake) Keychain.
  const stub: Stub = await startStub({ secondsPerChar: 0.001 });
  const h: Harness = await startDaemon({
    HOME: s.home,
    VODCA_SECURITY_BIN: s.env["VODCA_SECURITY_BIN"] as string,
    VODCA_KEYCHAIN: "on",
    ELEVENLABS_API_KEY: "",
    VODCA_ELEVENLABS_BASE_URL: stub.url,
  });
  const sink: TestSink = await connectTestSink(h.socket);
  cleanups.push(async () => {
    sink.close();
    await h.stop();
    await stub.close();
  });
  const said = await h.runAsync(["say", "Spoken by a daemon that only has the Keychain."]);
  assert.equal(said.code, 0, said.stderr);
  await waitFor(async () => stub.requests.length >= 1);
  // Doctor without the shell key still sees it.
  const d = s.run(["doctor"]);
  assert.match(d.out, /ok\s+elevenlabs key\s+in the Keychain/);
  const shellOnly = sandbox();
  const d2 = shellOnly.run(["doctor"], { env: { ELEVENLABS_API_KEY: KEY } });
  assert.match(d2.out, /FAIL\s+elevenlabs key\s+only in this shell/);
});

test("2: purge keeps the data when the services could not be stopped", () => {
  const s = sandbox({ bootoutFails: true });
  s.run(["setup", "--yes", "--helper", s.helper], { env: { ELEVENLABS_API_KEY: KEY } });
  mkdirSync(join(s.home, "vodca", "inbox"), { recursive: true });
  writeFileSync(join(s.home, "vodca", "inbox", "x.json"), "{}");
  const u = s.run(["uninstall", "--purge"]);
  assert.equal(u.code, 1);
  assert.match(u.err, /could not stop/);
  assert.ok(existsSync(join(s.home, "vodca", "inbox", "x.json")), "data kept");
});

test("3: uninstall leaves launch agents of another data root alone", () => {
  const s = sandbox();
  s.run(["setup", "--yes", "--helper", s.helper], {
    env: { ELEVENLABS_API_KEY: KEY, VODCA_HOME: join(s.home, "other") },
  });
  const plist = join(s.home, "Library", "LaunchAgents", "dev.vodca.daemon.plist");
  assert.ok(readFileSync(plist, "utf8").includes(join(s.home, "other")));
  const u = s.run(["uninstall"]);
  assert.match(u.out, /belongs to .*other/);
  assert.ok(existsSync(plist), "the other root's daemon stays");
});

test("4: purge keeps the restore record of a hook it could not remove", () => {
  const s = sandbox();
  mkdirSync(join(s.home, ".config", "opencode"), { recursive: true });
  s.run(["setup", "--yes", "--helper", s.helper], { env: { ELEVENLABS_API_KEY: KEY } });
  const plugin = join(s.home, ".config", "opencode", "plugins", "vodca.js");
  writeFileSync(plugin, `${readFileSync(plugin, "utf8")}// my note\n`);
  const u = s.run(["uninstall", "--purge"]);
  assert.equal(u.code, 1);
  assert.ok(existsSync(join(s.home, "vodca", "installs", "opencode.json")), "record kept");
  assert.ok(existsSync(plugin));
});

test("5: a hook that fails to install fails setup, even when the others succeed", () => {
  const s = sandbox();
  mkdirSync(join(s.home, ".codex"));
  writeFileSync(join(s.home, ".codex", "hooks.json"), "[]");
  mkdirSync(join(s.home, ".cursor"));
  const r = s.run(["setup", "--yes", "--helper", s.helper], { env: { ELEVENLABS_API_KEY: KEY } });
  assert.equal(r.code, 1);
  assert.match(r.err, /Codex/);
  assert.match(r.out, /Cursor hook installed/);
});

test("6: a relative --helper path is written to launchd as an absolute path", () => {
  const s = sandbox();
  const r = s.run(["setup", "--yes", "--helper", "./VoDCA.app/Contents/MacOS/vodca-helper"], {
    env: { ELEVENLABS_API_KEY: KEY },
    cwd: s.home,
  });
  assert.match(r.out, /app\s+installed/);
  const plist = readFileSync(
    join(s.home, "Library", "LaunchAgents", "dev.vodca.helper.plist"),
    "utf8",
  );
  // Resolved against the working directory, which is the real path of the temp folder.
  assert.ok(plist.includes(`<string>${realpathSync(s.helper)}</string>`), plist);
});
