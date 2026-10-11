import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "vodca-client";
import { mapClaudeCode } from "./claude-code.ts";

const base: Envelope = {
  v: 1,
  agent: "claude-code",
  received_at: "2026-10-11T00:00:00.000Z",
  cwd: "/tmp/x",
  host: { bundle_id: "dev.zed.Zed", entrypoint: "sdk-ts", term_program: "ghostty" },
  argv: [],
};

const stop = (extra: Record<string, unknown> = {}) => ({
  hook_event_name: "Stop",
  session_id: "s1",
  prompt_id: "p1",
  cwd: "/tmp/y",
  last_assistant_message: "  Hello there.  ",
  stop_hook_active: false,
  ...extra,
});

test("maps a Stop payload to a reply item", () => {
  const r = mapClaudeCode({ ...base, payload: stop() });
  assert.ok(r.ok);
  assert.equal(r.item.text, "Hello there.");
  assert.equal(r.item.kind, "reply");
  assert.equal(r.item.source.session_id, "s1");
  assert.equal(r.item.source.cwd, "/tmp/y");
  assert.equal(r.item.source.host?.bundle_id, "dev.zed.Zed");
  assert.match(r.item.text_hash, /^[0-9a-f]{64}$/);
});

test("rejects non-Stop events, cursor replays, empty text, bad payloads", () => {
  assert.equal(
    mapClaudeCode({ ...base, payload: stop({ hook_event_name: "SubagentStop" }) }).ok,
    false,
  );
  assert.equal(mapClaudeCode({ ...base, payload: stop({ cursor_version: "3.21" }) }).ok, false);
  assert.equal(
    mapClaudeCode({ ...base, payload: stop({ last_assistant_message: "   " }) }).ok,
    false,
  );
  assert.equal(mapClaudeCode({ ...base, payload: stop({ last_assistant_message: 5 }) }).ok, false);
  assert.equal(mapClaudeCode({ ...base, payload: "nope" }).ok, false);
  assert.equal(mapClaudeCode({ ...base }).ok, false);
});

test("stop_hook_active still captures", () => {
  assert.equal(mapClaudeCode({ ...base, payload: stop({ stop_hook_active: true }) }).ok, true);
});
