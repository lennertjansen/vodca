import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { sandbox } from "./sandbox.ts";

// Review 13 (PR #13) regressions: the cask and what Homebrew runs on upgrade.

const root = join(import.meta.dirname, "..");

function cask(sums: string): { status: number | null; stdout: string; stderr: string } {
  const t = mkdtempSync(join(tmpdir(), "vodca-cask-"));
  cpSync(join(root, "packaging"), join(t, "packaging"), { recursive: true });
  mkdirSync(join(t, "packages", "vodca"), { recursive: true });
  writeFileSync(join(t, "packages", "vodca", "package.json"), JSON.stringify({ version: "0.1.0" }));
  mkdirSync(join(t, "dist", "release"), { recursive: true });
  writeFileSync(join(t, "dist", "release", "SHA256SUMS"), sums);
  return spawnSync("/bin/sh", [join(t, "packaging", "cask.sh")], { encoding: "utf8" });
}

const good = `${"a".repeat(64)}  VoDCA-0.1.0-arm64.zip\n${"c".repeat(64)}  VoDCA-0.1.0-x86_64.zip\n`;

test("3: the cask removes nothing on upgrade", () => {
  const r = cask(good);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(
    r.stdout,
    /uninstall\s+script/,
    "no uninstaller Homebrew would also run on upgrade",
  );
  assert.doesNotMatch(r.stdout, /args:\s+\["uninstall"\]/);
  // Install steps run sandboxed without launchd's agents in view: the services restart themselves.
  assert.doesNotMatch(r.stdout, /postflight/);
  assert.match(r.stdout, /vodca uninstall/, "caveats say how to remove it for good");
  assert.match(r.stdout, /depends_on macos: :sonoma/);
});

test("1: the cask needs exactly one checksum per architecture", () => {
  const dup = cask(
    `${"a".repeat(64)}  VoDCA-0.1.0-arm64.zip\n${"b".repeat(64)}  VoDCA-0.1.0-arm64.zip\n${"c".repeat(64)}  VoDCA-0.1.0-x86_64.zip\n`,
  );
  assert.notEqual(dup.status, 0);
  assert.match(dup.stderr, /arm64/);
  const short = cask(`abc  VoDCA-0.1.0-arm64.zip\n${"c".repeat(64)}  VoDCA-0.1.0-x86_64.zip\n`);
  assert.notEqual(short.status, 0);
});

test("3: vodca restart restarts installed services and is a no-op on a fresh install", () => {
  const fresh = sandbox();
  const r0 = fresh.run(["restart"]);
  assert.equal(r0.code, 0, r0.err);
  assert.match(r0.out, /nothing to restart/);
  const s = sandbox();
  s.run(["setup", "--yes", "--helper", s.helper], {
    env: { ELEVENLABS_API_KEY: "test-key-0123456789abcdef" },
  });
  const r = s.run(["restart"]);
  assert.equal(r.code, 0, r.err);
  assert.match(readFileSync(s.log, "utf8"), /kickstart -k gui\/\d+\/dev\.vodca\.daemon/);
  assert.match(readFileSync(s.log, "utf8"), /kickstart -k gui\/\d+\/dev\.vodca\.helper/);
});
