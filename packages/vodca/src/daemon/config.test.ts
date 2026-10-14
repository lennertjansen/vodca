import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadConfig } from "./config.ts";

test("missing file gives defaults, no warnings", () => {
  const { config, warnings } = loadConfig("/nonexistent/config.toml");
  assert.equal(config.tts.model, "eleven_v4_turbo");
  assert.equal(config.playback.rate, 1);
  assert.deepEqual(warnings, []);
});

test("partial file overrides, unknown keys warn, invalid values fall back", () => {
  const dir = mkdtempSync(join(tmpdir(), "vodca-cfg-"));
  try {
    const p = join(dir, "config.toml");
    writeFileSync(p, '[tts]\nvoice = "abc"\n[nope]\nx = 1\n');
    const r = loadConfig(p);
    assert.equal(r.config.tts.voice, "abc");
    assert.equal(r.config.tts.model, "eleven_v4_turbo");
    assert.deepEqual(r.warnings, ["config: unknown key nope"]);
    writeFileSync(p, "[playback]\nrate = 9\n");
    const bad = loadConfig(p);
    assert.equal(bad.config.playback.rate, 1);
    assert.match(bad.warnings[0] ?? "", /invalid/);
    writeFileSync(p, "this is = = not toml");
    assert.match(loadConfig(p).warnings[0] ?? "", /unreadable/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("enabling capture flags that are not implemented yet warns", () => {
  const dir = mkdtempSync(join(tmpdir(), "vodca-cfg-"));
  try {
    const p = join(dir, "config.toml");
    writeFileSync(p, "[capture]\nauto_play = true\nchime = true\n");
    const r = loadConfig(p);
    assert.equal(r.warnings.filter((w) => /not implemented/.test(w)).length, 2);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
