import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  claudeCodeHookStatus,
  hookCommand,
  installClaudeCodeHook,
  uninstallClaudeCodeHook,
} from "./hooks.ts";

test("install merges into existing settings, is idempotent, updates path, uninstall restores shape", () => {
  const dir = mkdtempSync(join(tmpdir(), "vodca-hooks-"));
  try {
    const p = join(dir, "settings.json");
    const original = {
      model: "x",
      hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }], Notification: [] },
    };
    writeFileSync(p, JSON.stringify(original));
    assert.equal(installClaudeCodeHook(["/opt/vodca"], p).changed, true);
    assert.equal(installClaudeCodeHook(["/opt/vodca"], p).changed, false);
    assert.equal(claudeCodeHookStatus(p).command, "/opt/vodca hook claude-code");
    assert.equal(installClaudeCodeHook(["/new path/vodca"], p).changed, true);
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
    installClaudeCodeHook(["/opt/vodca"], p);
    assert.deepEqual(JSON.parse(readFileSync(p, "utf8")), {
      hooks: { Stop: [{ hooks: [{ type: "command", command: "/opt/vodca hook claude-code" }] }] },
    });
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("an async hook at the current path is made synchronous on reinstall", () => {
  const dir = mkdtempSync(join(tmpdir(), "vodca-hooks-"));
  try {
    const p = join(dir, "settings.json");
    writeFileSync(
      p,
      JSON.stringify({
        hooks: {
          Stop: [
            { hooks: [{ type: "command", command: "/opt/vodca hook claude-code", async: true }] },
          ],
        },
      }),
    );
    assert.equal(installClaudeCodeHook(["/opt/vodca"], p).changed, true);
    const s = JSON.parse(readFileSync(p, "utf8"));
    assert.equal(s.hooks.Stop[0].hooks[0].async, undefined);
    assert.equal(installClaudeCodeHook(["/opt/vodca"], p).changed, false);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("a dev install through node quotes each argument and the command actually runs", async () => {
  const { spawnSync } = await import("node:child_process");
  const { resolve } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "vodca hooks dev "));
  try {
    const p = join(dir, "settings.json");
    const main = resolve(import.meta.dirname, "main.ts");
    installClaudeCodeHook([process.execPath, main], p);
    const cmd = claudeCodeHookStatus(p).command ?? "";
    assert.equal(cmd, hookCommand([process.execPath, main]));
    const r = spawnSync("/bin/sh", ["-c", cmd], {
      input: "",
      env: { ...process.env, VODCA_HOME: join(dir, "home") },
    });
    assert.equal(r.status, 0, String(r.stderr));
    assert.equal(String(r.stdout), "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
