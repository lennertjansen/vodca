import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { linkDirs, putOnPath, removeFromPath, shellQuote } from "./pathlink.ts";

/** A temp root with a stand-in for the CLI inside an app whose name needs quoting. */
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "vodca-link-")));
  const macos = join(root, "My Apps", "VoDCA.app", "Contents", "MacOS");
  mkdirSync(macos, { recursive: true });
  const self = join(macos, "vodca");
  writeFileSync(self, "#!/bin/sh\n");
  chmodSync(self, 0o755);
  const bin = join(root, "bin");
  mkdirSync(bin);
  return { root, self, bin, installs: join(root, "installs") };
}

test("the default directories, and the override that replaces them", () => {
  assert.deepEqual(linkDirs({}, "/Users/me"), [
    { dir: "/opt/homebrew/bin" },
    { dir: "/usr/local/bin" },
    { dir: "/Users/me/.local/bin", onlyOnPath: true },
  ]);
  assert.deepEqual(linkDirs({ VODCA_LINK_DIRS: "/a:/b::" }), [{ dir: "/a" }, { dir: "/b" }]);
  assert.deepEqual(
    linkDirs({ VODCA_LINK_DIRS: "" }),
    [],
    "set but empty: nowhere, not the defaults",
  );
});

test("shell quoting leaves plain paths alone and survives spaces and quotes", () => {
  assert.equal(shellQuote("/usr/local/bin/vodca"), "/usr/local/bin/vodca");
  assert.equal(shellQuote("/My Apps/vodca"), "'/My Apps/vodca'");
  assert.equal(shellQuote("/it's/vodca"), "'/it'\\''s/vodca'");
});

test("a directory that only counts on PATH is skipped until it is there", () => {
  const f = fixture();
  const dirs = [{ dir: f.bin, onlyOnPath: true }];
  assert.deepEqual(putOnPath(f.self, f.installs, { PATH: "/usr/bin" }, dirs), [
    "not linked: no directory to link vodca into",
  ]);
  assert.equal(existsSync(join(f.bin, "vodca")), false);
  const lines = putOnPath(f.self, f.installs, { PATH: `/usr/bin:${f.bin}` }, dirs);
  assert.deepEqual(lines, [`linked ${join(f.bin, "vodca")} -> ${f.self}`]);
  assert.equal(readlinkSync(join(f.bin, "vodca")), f.self);
  assert.equal(removeFromPath(f.installs), `removed ${join(f.bin, "vodca")}`);
  assert.equal(removeFromPath(f.installs), null);
});

test("the sudo command creates a missing directory on PATH and quotes what needs it", () => {
  const f = fixture();
  const missing = join(f.root, "usr local", "bin");
  const lines = putOnPath(f.self, f.installs, { PATH: `/usr/bin:${missing}` }, [{ dir: missing }]);
  assert.equal(
    lines.at(-1),
    `sudo mkdir -p '${missing}' && sudo ln -s '${f.self}' '${missing}/vodca'`,
  );
  assert.equal(existsSync(missing), false);
  assert.equal(existsSync(f.installs), false, "nothing linked, nothing recorded");
});

test("a stale VoDCA link in a read-only directory gets a command that replaces it", () => {
  const f = fixture();
  symlinkSync("/Old/VoDCA.app/Contents/MacOS/vodca", join(f.bin, "vodca"));
  chmodSync(f.bin, 0o555);
  try {
    const lines = putOnPath(f.self, f.installs, { PATH: "/usr/bin" }, [{ dir: f.bin }]);
    assert.equal(lines.at(-1), `sudo ln -sfn '${f.self}' ${join(f.bin, "vodca")}`);
  } finally {
    chmodSync(f.bin, 0o755);
  }
});

test("another vodca earlier on PATH is pointed out, not touched", () => {
  const f = fixture();
  const early = join(f.root, "early");
  mkdirSync(early);
  writeFileSync(join(early, "vodca"), "other");
  const lines = putOnPath(f.self, f.installs, { PATH: `${early}:${f.bin}` }, [
    { dir: early },
    { dir: f.bin },
  ]);
  assert.deepEqual(lines, [
    `linked ${join(f.bin, "vodca")} -> ${f.self}`,
    `another vodca comes first on PATH: ${join(early, "vodca")}`,
  ]);
});
