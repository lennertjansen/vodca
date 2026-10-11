import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { claudeCodeHookStatus, installClaudeCodeHook, uninstallClaudeCodeHook } from "./hooks.ts";

test("install merges into existing settings, is idempotent, updates path, uninstall restores shape", () => {
  const dir = mkdtempSync(join(tmpdir(), "vodca-hooks-"));
  try {
    const p = join(dir, "settings.json");
    const original = {
      model: "x",
      hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }], Notification: [] },
    };
    writeFileSync(p, JSON.stringify(original));
    assert.equal(installClaudeCodeHook("/opt/vodca", p).changed, true);
    assert.equal(installClaudeCodeHook("/opt/vodca", p).changed, false);
    assert.equal(claudeCodeHookStatus(p).command, "/opt/vodca hook claude-code");
    assert.equal(installClaudeCodeHook("/new path/vodca", p).changed, true);
    assert.equal(claudeCodeHookStatus(p).command, '"/new path/vodca" hook claude-code');
    const s = JSON.parse(readFileSync(p, "utf8"));
    assert.equal(s.hooks.Stop.length, 2, "existing hook group untouched");
    assert.equal(s.hooks.Stop[0].hooks[0].command, "say done");
    assert.ok(readFileSync(`${p}.vodca-backup`, "utf8").length > 0);
    assert.equal(uninstallClaudeCodeHook(p).changed, true);
    assert.deepEqual(JSON.parse(readFileSync(p, "utf8")), original);
    assert.equal(uninstallClaudeCodeHook(p).changed, false);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("install into a missing settings file creates it", () => {
  const dir = mkdtempSync(join(tmpdir(), "vodca-hooks-"));
  try {
    const p = join(dir, "settings.json");
    installClaudeCodeHook("/opt/vodca", p);
    assert.deepEqual(JSON.parse(readFileSync(p, "utf8")), {
      hooks: { Stop: [{ hooks: [{ type: "command", command: "/opt/vodca hook claude-code" }] }] },
    });
  } finally {
    rmSync(dir, { recursive: true });
  }
});
