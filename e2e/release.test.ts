import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// Review 13: release checksums. Works on a copy of packaging/ with fake zips; nothing is signed.

const root = join(import.meta.dirname, "..");

function tree(version = "0.1.0") {
  const t = mkdtempSync(join(tmpdir(), "vodca-rel-"));
  cpSync(join(root, "packaging"), join(t, "packaging"), { recursive: true });
  mkdirSync(join(t, "packages", "vodca"), { recursive: true });
  writeFileSync(join(t, "packages", "vodca", "package.json"), JSON.stringify({ version }));
  mkdirSync(join(t, "dist", "release"), { recursive: true });
  const zip = (arch: string, body: string) =>
    writeFileSync(join(t, "dist", "release", `VoDCA-${version}-${arch}.zip`), body);
  const run = (script: string) =>
    spawnSync("/bin/sh", [join(t, "packaging", script)], { encoding: "utf8" });
  return {
    t,
    zip,
    run,
    sums: () => readFileSync(join(t, "dist", "release", "SHA256SUMS"), "utf8"),
  };
}

test("checksums are rebuilt from the zips on disk, one line per file, after a retry or a single-arch build", () => {
  const r = tree();
  r.zip("arm64", "old arm build");
  r.zip("x86_64", "intel build");
  // A stale manifest left by an interrupted run.
  writeFileSync(
    join(r.t, "dist", "release", "SHA256SUMS"),
    `${"0".repeat(64)}  VoDCA-0.1.0-arm64.zip\n`,
  );
  r.zip("arm64", "new arm build");
  const s = r.run("sums.sh");
  assert.equal(s.status, 0, s.stderr);
  const lines = r.sums().trim().split("\n");
  assert.equal(lines.length, 2, r.sums());
  assert.equal(lines.filter((l) => l.endsWith("arm64.zip")).length, 1);
  assert.ok(!r.sums().includes("0".repeat(64)), "stale entry gone");
});

test("a notarized release refuses uncommitted changes; a trial build does not", () => {
  const t = mkdtempSync(join(tmpdir(), "vodca-dirty-"));
  cpSync(join(root, "packaging"), join(t, "packaging"), { recursive: true });
  mkdirSync(join(t, "packages", "vodca"), { recursive: true });
  writeFileSync(join(t, "packages", "vodca", "package.json"), JSON.stringify({ version: "0.1.0" }));
  const git = (...a: string[]) => spawnSync("git", ["-C", t, ...a], { encoding: "utf8" });
  git("init", "-q");
  git("-c", "user.email=t@t", "-c", "user.name=t", "add", ".");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
  writeFileSync(join(t, "packaging", "uncommitted.txt"), "x");
  const r = spawnSync("/bin/sh", [join(t, "packaging", "release.sh")], { encoding: "utf8" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /uncommitted changes/);
  // A trial build gets past the check (it stops later, at the version files this tree lacks).
  const trial = spawnSync("/bin/sh", [join(t, "packaging", "release.sh"), "--no-notarize"], {
    encoding: "utf8",
  });
  assert.doesNotMatch(trial.stderr, /uncommitted changes/);
});
