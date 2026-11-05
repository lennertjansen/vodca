import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { BIN } from "./harness.ts";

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
