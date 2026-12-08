import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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

test("a notarized release builds only the captured commit: mid-build edits and ignored files cannot reach it", () => {
  const t = mkdtempSync(join(tmpdir(), "vodca-snap-"));
  cpSync(join(root, "packaging"), join(t, "packaging"), { recursive: true });
  const put = (rel: string, body: string) => {
    mkdirSync(dirname(join(t, rel)), { recursive: true });
    writeFileSync(join(t, rel), body);
  };
  put(".gitignore", "node_modules/\ndist/\n.stubs/\n");
  put("packages/vodca/package.json", JSON.stringify({ version: "0.1.0" }));
  put("packages/vodca/src/version.ts", 'export const VERSION = "0.1.0";\n');
  put("packages/vodca/src/cli/main.ts", "COMMITTED-CLI\n");
  put("helper/Sources/VodcaHelper/main.swift", 'let helperVersion = "0.1.0"\nCOMMITTED-HELPER\n');
  put("LICENSE", "COMMITTED-LICENSE\n");
  put("THIRD_PARTY_NOTICES.md", "COMMITTED-NOTICES\n");
  const git = (...a: string[]) =>
    spawnSync("git", ["-C", t, "-c", "user.email=t@t", "-c", "user.name=t", ...a], {
      encoding: "utf8",
    });
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "init");
  const head = git("rev-parse", "HEAD").stdout.trim();
  // Ignored by git, so status stays clean, but a build from this checkout would pick it up.
  put("packages/vodca/node_modules/marker", "IGNORED-INPUT\n");

  // Stub tools: the CLI "compile" concatenates its inputs and then edits the original checkout,
  // like someone working on a branch while a release builds.
  const stubs = join(t, ".stubs");
  const edited = join(t, "helper/Sources/VodcaHelper/main.swift");
  put(
    ".stubs/pnpm",
    `#!/bin/sh
[ "$1" = exec ] || exit 0
for a in "$@"; do case "$a" in --outfile) next=1 ;; *) [ -n "\${next:-}" ] && out="$a" && next= ;; esac; done
cat src/cli/main.ts > "$out"
[ -f node_modules/marker ] && cat node_modules/marker >> "$out"
echo MID-BUILD-EDIT >> "${edited}"
exit 0
`,
  );
  put(
    ".stubs/swift",
    `#!/bin/sh
case "$*" in
  *--show-bin-path*) echo "$PWD/.stubbin" ;;
  *) mkdir -p .stubbin; cat Sources/VodcaHelper/main.swift > .stubbin/vodca-helper ;;
esac
`,
  );
  for (const tool of ["codesign", "xcrun", "spctl"]) put(`.stubs/${tool}`, "#!/bin/sh\nexit 0\n");
  for (const tool of ["pnpm", "swift", "codesign", "xcrun", "spctl"])
    chmodSync(join(stubs, tool), 0o755);

  const r = spawnSync("/bin/sh", [join(t, "packaging", "release.sh"), "--arch", "arm64"], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${stubs}:${process.env["PATH"]}`, VODCA_SIGN_IDENTITY: "stub" },
  });
  assert.equal(r.status, 0, r.stderr);
  const app = join(t, "dist/release/arm64/VoDCA.app/Contents/MacOS");
  const cli = readFileSync(join(app, "vodca"), "utf8");
  const helper = readFileSync(join(app, "vodca-helper"), "utf8");
  assert.match(cli, /COMMITTED-CLI/);
  assert.doesNotMatch(cli, /IGNORED-INPUT/, "ignored files stay out");
  assert.match(helper, /COMMITTED-HELPER/);
  assert.doesNotMatch(helper, /MID-BUILD-EDIT/, "edits during the build stay out");
  // My license and the third-party notices ship inside the bundle.
  const resources = join(t, "dist/release/arm64/VoDCA.app/Contents/Resources");
  assert.match(readFileSync(join(resources, "LICENSE"), "utf8"), /COMMITTED-LICENSE/);
  assert.match(
    readFileSync(join(resources, "THIRD_PARTY_NOTICES.md"), "utf8"),
    /COMMITTED-NOTICES/,
  );
  assert.equal(readFileSync(join(t, "dist/release/COMMIT"), "utf8").trim(), head);
});
