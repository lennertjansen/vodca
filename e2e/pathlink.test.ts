import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { BIN } from "./harness.ts";
import { sandbox as base } from "./sandbox.ts";

// `vodca setup` puts vodca on PATH for installs without Homebrew. Every directory it may link into
// is inside the sandbox (VODCA_LINK_DIRS), so no real bin directory is ever touched.

const sandbox = () => {
  const s = base();
  const run = (args: string[], env: NodeJS.ProcessEnv = {}) =>
    s.run(args, { env: { ELEVENLABS_API_KEY: "test-key-0123456789abcdef", ...env } });
  const setup = (env: NodeJS.ProcessEnv = {}) => run(["setup", "--yes", "--helper", s.helper], env);
  return { ...s, run, setup, link: join(s.links, "vodca") };
};
const real = realpathSync(BIN);
const isLink = (p: string) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

test("setup links vodca into the first writable directory; uninstall removes exactly that link", () => {
  const s = sandbox();
  const missing = join(s.home, "no-such-bin");
  const second = join(s.home, "second");
  mkdirSync(second);
  const env = { VODCA_LINK_DIRS: `${missing}:${s.links}:${second}` };

  const r = s.setup(env);
  assert.match(r.out, /path\s+linked .*links\/vodca -> /);
  assert.match(r.out, /is not on your PATH/, "the sandbox PATH does not hold the directory");
  assert.equal(readlinkSync(s.link), real);
  assert.equal(existsSync(missing), false, "a missing directory is not created");
  assert.equal(existsSync(join(second, "vodca")), false, "only one link");

  // Again: nothing changes, and it says so.
  const again = s.setup(env);
  assert.match(again.out, /path\s+already linked/);
  assert.equal(readlinkSync(s.link), real);

  const other = join(s.links, "other");
  writeFileSync(other, "mine");
  const u = s.run(["uninstall"], env);
  assert.equal(u.code, 0, u.err);
  assert.match(u.out, /path\s+removed .*links\/vodca/);
  assert.equal(isLink(s.link), false);
  assert.equal(readFileSync(other, "utf8"), "mine");
  assert.doesNotMatch(s.run(["uninstall"], env).out, /path/, "nothing left to remove");
});

test("a directory on PATH gets the link without a note, and the next setup finds it there", () => {
  const s = sandbox();
  const env = { PATH: `${s.env["PATH"]}:${s.links}` };
  const r = s.setup(env);
  assert.match(r.out, /path\s+linked /);
  assert.doesNotMatch(r.out, /is not on your PATH/);
  assert.match(s.setup(env).out, /path\s+vodca is on PATH \(.*links\/vodca\)/);
  // Found on PATH, it is still the link setup made: uninstall removes it.
  assert.equal(s.run(["uninstall"], env).code, 0);
  assert.equal(isLink(s.link), false);
});

test("a file that is not a VoDCA link is never overwritten, nor removed by uninstall", () => {
  const s = sandbox();
  const script = "#!/bin/sh\necho someone else\n";
  writeFileSync(s.link, script);
  chmodSync(s.link, 0o755);
  const elsewhere = join(s.home, "elsewhere");
  mkdirSync(elsewhere);
  const foreign = join(elsewhere, "vodca");
  symlinkSync("/usr/bin/true", foreign);

  const r = s.setup({ VODCA_LINK_DIRS: `${s.links}:${elsewhere}` });
  assert.match(r.out, /path\s+not linked/);
  assert.match(r.out, /links\/vodca/);
  assert.doesNotMatch(r.out, /sudo/, "no hint that would overwrite it either");
  assert.equal(readFileSync(s.link, "utf8"), script);
  assert.equal(readlinkSync(foreign), "/usr/bin/true");
  assert.match(r.out, /hooks\s+/, "the steps after it still ran");
  assert.doesNotMatch(r.err, /failed/);

  assert.equal(s.run(["uninstall"]).code, 0);
  assert.equal(readFileSync(s.link, "utf8"), script);
  assert.equal(readlinkSync(foreign), "/usr/bin/true");
});

test("a link that already points at this binary is left alone, reported, and survives uninstall", () => {
  const s = sandbox();
  // What Homebrew does: its own link, in a directory on PATH.
  symlinkSync(real, s.link);
  const env = { PATH: `${s.env["PATH"]}:${s.links}` };
  const r = s.setup(env);
  assert.match(r.out, /path\s+vodca is on PATH \(.*links\/vodca\)/);
  const u = s.run(["uninstall"], env);
  assert.equal(u.code, 0, u.err);
  assert.doesNotMatch(u.out, /path/);
  assert.equal(readlinkSync(s.link), real, "not setup's link, so not uninstall's to remove");
});

test("a stale link to a VoDCA.app that moved is replaced", () => {
  const s = sandbox();
  symlinkSync(join(s.home, "Old", "VoDCA.app", "Contents", "MacOS", "vodca"), s.link);
  const r = s.setup();
  assert.match(r.out, /path\s+linked /);
  assert.equal(readlinkSync(s.link), real);
});

test("no writable directory: setup prints the sudo command and carries on", () => {
  const s = sandbox();
  chmodSync(s.links, 0o555);
  try {
    const r = s.setup();
    assert.ok(
      r.out.split("\n").some((l) => l.trim() === `sudo ln -s ${real} ${s.link}`),
      `the exact command, on one line:\n${r.out}`,
    );
    assert.equal(isLink(s.link), false);
    assert.match(r.out, /hooks\s+/, "setup went on");
    assert.doesNotMatch(r.err, /failed/);
    assert.equal(s.run(["uninstall"]).code, 0);
  } finally {
    chmodSync(s.links, 0o755);
  }
});

test("a link someone repointed after setup is not uninstall's to remove", () => {
  const s = sandbox();
  s.setup();
  assert.equal(readlinkSync(s.link), real);
  unlinkSync(s.link);
  symlinkSync("/usr/bin/true", s.link);
  const u = s.run(["uninstall"]);
  assert.equal(u.code, 0, u.err);
  assert.equal(readlinkSync(s.link), "/usr/bin/true");
});
