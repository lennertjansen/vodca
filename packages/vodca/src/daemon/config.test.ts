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
    writeFileSync(p, '[tts]\nvoice = "abc"\nvoice_id = "typo"\n[nope]\nx = 1\n');
    const r = loadConfig(p);
    assert.equal(r.config.tts.voice, "abc");
    assert.equal(r.config.tts.model, "eleven_v4_turbo");
    assert.deepEqual(r.warnings, ["config: unknown key tts.voice_id", "config: unknown key nope"]);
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

test("hotkey and speed defaults, overrides keep the other defaults", () => {
  const d = loadConfig("/nonexistent/config.toml").config;
  assert.equal(d.hotkeys.speak_selection, "ctrl+alt+cmd+s");
  assert.deepEqual(d.playback.rate_steps, [1, 1.1, 1.25, 1.4]);
  const dir = mkdtempSync(join(tmpdir(), "vodca-cfg-"));
  try {
    const p = join(dir, "config.toml");
    writeFileSync(p, '[hotkeys]\nspeak_selection = "ctrl+shift+s"\nstop = ""\n');
    const c = loadConfig(p).config;
    assert.equal(c.hotkeys.speak_selection, "ctrl+shift+s");
    assert.equal(c.hotkeys.stop, "");
    assert.equal(c.hotkeys.toggle, "ctrl+alt+cmd+p");
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("capture rules: defaults, per-agent sources, unknown source keys rejected", () => {
  const d = loadConfig("/nonexistent/config.toml").config;
  assert.equal(d.capture.auto_play, false);
  assert.equal(d.limits.max_queue, 10);
  const dir = mkdtempSync(join(tmpdir(), "vodca-cfg-"));
  try {
    const p = join(dir, "config.toml");
    writeFileSync(
      p,
      "[capture]\nauto_play = true\nchime = true\n[capture.sources.cursor]\nenabled = false\n[capture.sources.codex]\nauto_play = false\n",
    );
    const r = loadConfig(p);
    assert.deepEqual(r.warnings, []);
    assert.equal(r.config.capture.sources["cursor"]?.enabled, false);
    assert.equal(r.config.capture.sources["codex"]?.auto_play, false);
    writeFileSync(p, "[capture.sources.codex]\nautoplay = true\n");
    assert.match(loadConfig(p).warnings[0] ?? "", /invalid/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("speech defaults skip code and redact, an unknown code block mode warns", () => {
  const d = loadConfig("/nonexistent/config.toml").config;
  assert.equal(d.speech.code_blocks, "skip");
  assert.equal(d.speech.redact, true);
  const dir = mkdtempSync(join(tmpdir(), "vodca-cfg-"));
  try {
    const p = join(dir, "config.toml");
    writeFileSync(p, '[speech]\ncode_blocks = "announce"\n');
    assert.equal(loadConfig(p).config.speech.code_blocks, "announce");
    writeFileSync(p, '[speech]\ncode_blocks = "sing"\n');
    const bad = loadConfig(p);
    assert.equal(bad.config.speech.code_blocks, "skip");
    assert.match(bad.warnings[0] ?? "", /invalid/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
