import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { BIN, startDaemon, waitFor } from "./harness.ts";
import { sandbox } from "./sandbox.ts";
import { connectTestSink } from "./test-sink.ts";

const run = (args: string[]) => {
  const r = spawnSync(BIN, args, {
    encoding: "utf8",
    env: { ...process.env, VODCA_KEYCHAIN: "off" },
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
};

test("asking for help prints usage on stdout and exits 0", () => {
  for (const flag of ["help", "--help", "-h"]) {
    const r = run([flag]);
    assert.equal(r.code, 0, flag);
    assert.match(r.out, /^usage:/, flag);
    assert.equal(r.err, "", flag);
  }
});

test("every version spelling prints the version", () => {
  for (const flag of ["version", "--version", "-v"]) {
    const r = run([flag]);
    assert.equal(r.code, 0, flag);
    assert.match(r.out, /^vodca \d+\.\d+\.\d+\n$/, flag);
  }
});

test("an unknown command is a usage error: usage on stderr, exit 2", () => {
  const r = run(["nonsense"]);
  assert.equal(r.code, 2);
  assert.match(r.err, /usage:/);
  assert.equal(r.out, "");
});

test("usage lines up its descriptions, lists helper restart and names the aliases", () => {
  const usage = run(["help"]).out;
  const line = (start: string) =>
    usage.split("\n").find((l) => l.startsWith(`  vodca ${start}`)) ?? "";
  // Where the description starts: after the first run of two or more spaces behind the command.
  const column = (l: string) => {
    const m = /\S {2,}(?=\S)/.exec(l);
    return m ? m.index + m[0].length : -1;
  };
  assert.ok(column(line("play")) > 0);
  for (const cmd of ["seek", "say [text]", "say --raw", "read", "rate", "inbox", "restart"])
    assert.equal(column(line(cmd)), column(line("play")), `${cmd} description column`);
  assert.match(usage, /vodca helper .*\brestart\b/);
  assert.match(usage, /^\s+aliases: pour = say, neat = say --raw$/m);
  assert.doesNotMatch(usage, /\((pour|neat)\)/);
});

test("without a daemon the hint is setup when nothing is installed, restart when it is", () => {
  const s = sandbox();
  const fresh = s.run(["status"]);
  assert.equal(fresh.code, 1);
  assert.match(fresh.err, /daemon not running.*vodca setup/);
  assert.doesNotMatch(fresh.err, /daemon run/);
  // The launchctl stub starts nothing, so the daemon is installed and still not running.
  assert.equal(s.run(["daemon", "install"]).code, 0);
  const installed = s.run(["status"]);
  assert.equal(installed.code, 1);
  assert.match(installed.err, /daemon not running.*vodca restart/);
  assert.doesNotMatch(installed.err, /vodca setup/);
});

test("a daemon without a key says where it looks: the Keychain under launchd, the shell too by hand", async () => {
  for (const managed of [true, false]) {
    const h = await startDaemon({
      ELEVENLABS_API_KEY: "",
      ...(managed ? { VODCA_MANAGED: "1" } : {}),
    });
    const sink = await connectTestSink(h.socket);
    try {
      const r = await h.runAsync(["say", "No key to say this with."]);
      // The failure reaches the user on the command line or as the playback error, whichever is first.
      const error = await waitFor(async () => {
        const state = JSON.parse((await h.runAsync(["status", "--json"])).stdout);
        return r.stderr || state.playback.error?.message;
      });
      assert.match(error, /no ElevenLabs API key/);
      assert.match(error, /vodca setup/);
      if (managed) assert.doesNotMatch(error, /ELEVENLABS_API_KEY/);
      else assert.match(error, /ELEVENLABS_API_KEY.*vodca daemon run/);
    } finally {
      sink.close();
      await h.stop();
    }
  }
});
