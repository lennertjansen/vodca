import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import {
  AGENTS,
  INTEGRATIONS,
  install,
  openCodePlugin,
  status,
  uninstall,
} from "./integrations.ts";

let home: string;
let installs: string;
const realHome = process.env["HOME"];
before(() => {
  home = mkdtempSync(join(tmpdir(), "vodca-int-"));
  installs = join(home, "vodca", "installs");
  process.env["HOME"] = home;
});
after(() => {
  process.env["HOME"] = realHome;
  rmSync(home, { recursive: true });
});

const BIN = ["/opt/vodca"];
/** Existing configs with formatting and entries vodca must leave exactly as they were. */
const ORIGINAL: Record<string, string> = {
  "claude-code":
    '{"model":"x",  "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "say done"}]}]}}',
  codex:
    '{\n\t"hooks": {"PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": "./check"}]}]}\n}',
  cursor: '{ "version": 1, "hooks": { "afterFileEdit": [ { "command": "./hooks/format.sh" } ] } }',
};

for (const agent of AGENTS) {
  const it = INTEGRATIONS[agent];

  test(`${agent}: install, reinstall at a new path, uninstall restores the file byte for byte`, () => {
    const p = it.path();
    const original = ORIGINAL[agent];
    if (original !== undefined) {
      mkdirSync(join(p, ".."), { recursive: true });
      writeFileSync(p, original, { mode: 0o640 });
    }
    assert.equal(install(it, BIN, installs).changed, true);
    assert.equal(install(it, BIN, installs).changed, false, "idempotent");
    assert.equal(status(it, BIN).current, true);
    assert.equal(install(it, ["/new path/vodca"], installs).changed, true);
    assert.equal(status(it, ["/new path/vodca"]).command, `'/new path/vodca' hook ${agent}`);
    assert.equal(uninstall(it, installs).changed, true);
    if (original === undefined) assert.equal(existsSync(p), false, "file vodca created is gone");
    else {
      assert.equal(readFileSync(p, "utf8"), original);
      assert.equal(statSync(p).mode & 0o777, 0o640, "mode restored");
    }
    assert.equal(uninstall(it, installs).changed, false);
    assert.equal(status(it, BIN).installed, false);
  });
}

test("a config created from nothing goes away with the directories vodca made", () => {
  const it = INTEGRATIONS.opencode;
  const dir = join(home, ".config", "opencode");
  assert.equal(existsSync(dir), false);
  install(it, BIN, installs);
  assert.ok(existsSync(it.path()));
  uninstall(it, installs);
  assert.equal(existsSync(dir), false);
  assert.equal(existsSync(join(home, ".config")), false, "parents vodca created go too");
});

test("edited after install: uninstall takes out only the vodca entry", () => {
  const it = INTEGRATIONS.cursor;
  rmSync(it.path(), { force: true });
  install(it, BIN, installs);
  const cfg = JSON.parse(readFileSync(it.path(), "utf8"));
  cfg.hooks.stop = [{ command: "./mine.sh" }];
  writeFileSync(it.path(), JSON.stringify(cfg));
  const r = uninstall(it, installs);
  assert.match(r.message, /changed since install/);
  assert.deepEqual(JSON.parse(readFileSync(it.path(), "utf8")), {
    version: 1,
    hooks: { stop: [{ command: "./mine.sh" }] },
  });
  rmSync(it.path());
});

test("Claude Code: upgrading a pre-record hook drops async, and uninstall removes it for good", () => {
  const it = INTEGRATIONS["claude-code"];
  writeFileSync(
    it.path(),
    JSON.stringify({
      hooks: {
        Stop: [
          { hooks: [{ type: "command", command: "/old/vodca hook claude-code", async: true }] },
        ],
      },
    }),
  );
  assert.equal(install(it, BIN, installs).changed, true, "async hook gets rewritten");
  assert.equal(JSON.parse(readFileSync(it.path(), "utf8")).hooks.Stop[0].hooks[0].async, undefined);
  assert.equal(uninstall(it, installs).changed, true);
  assert.deepEqual(JSON.parse(readFileSync(it.path(), "utf8")), {});
  rmSync(it.path());
});

test("a config that is not a JSON object is never touched", () => {
  const it = INTEGRATIONS.codex;
  writeFileSync(it.path(), "[1, 2]");
  assert.throws(() => install(it, BIN, installs), /not a JSON object/);
  assert.equal(readFileSync(it.path(), "utf8"), "[1, 2]");
  rmSync(it.path());
});

test("the OpenCode plugin names the exact hook command and is found again", () => {
  const src = openCodePlugin(["/a b/vodca"]);
  assert.match(src, /const COMMAND = \["\/a b\/vodca","hook","opencode"\];/);
  assert.equal(INTEGRATIONS.opencode.find(src), "'/a b/vodca' hook opencode");
  assert.equal(INTEGRATIONS.opencode.find("export const Other = 1;"), null);
});

test("uninstall says what it did: deleted a file vodca created, restored one it changed", () => {
  const created = INTEGRATIONS.codex;
  rmSync(created.path(), { force: true });
  install(created, BIN, installs);
  const r1 = uninstall(created, installs);
  assert.match(r1.message, /deleted .*hooks\.json, vodca created it/);
  assert.doesNotMatch(r1.message, /restored/);

  const changed = INTEGRATIONS.cursor;
  writeFileSync(changed.path(), '{"version":1,"hooks":{}}');
  install(changed, BIN, installs);
  const r2 = uninstall(changed, installs);
  assert.match(r2.message, /restored/);
  rmSync(changed.path());

  // A plugin from before install records: removed without a record, still a deletion.
  const plugin = INTEGRATIONS.opencode;
  mkdirSync(join(plugin.path(), ".."), { recursive: true });
  writeFileSync(plugin.path(), openCodePlugin(BIN));
  const r3 = uninstall(plugin, installs);
  assert.match(r3.message, /deleted/);
});
