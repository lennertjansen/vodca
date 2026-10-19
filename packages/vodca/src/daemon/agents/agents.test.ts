import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Envelope } from "vodca-client";
import { mapEnvelope } from "./index.ts";

const dir = join(import.meta.dirname, "..", "..", "..", "..", "..", "fixtures", "hooks");

const envelope = (agent: string, payload: unknown): Envelope => ({
  v: 1,
  agent,
  received_at: "2026-10-19T00:00:00.000Z",
  cwd: "/tmp/hook-cwd",
  host: { bundle_id: null, entrypoint: null, term_program: "ghostty" },
  argv: [],
  payload,
});

/** Every recorded payload: `*.json` maps to a reply, unless its name says it is ignored. */
for (const agent of readdirSync(dir)) {
  for (const name of readdirSync(join(dir, agent)).filter((n) => n.endsWith(".json"))) {
    test(`hook fixture ${agent}/${name}`, () => {
      const payload = JSON.parse(readFileSync(join(dir, agent, name), "utf8"));
      const r = mapEnvelope(envelope(agent, payload));
      const ignored = /empty|subagent|ignored/.test(name);
      assert.equal(r.ok, !ignored, r.ok ? "mapped" : r.reason);
      if (r.ok) {
        assert.equal(r.item.agent, agent);
        assert.equal(r.item.kind, "reply");
        assert.ok(r.item.text.length > 0);
        assert.ok(r.item.source.session_id, "session id mapped");
      }
    });
  }
}

test("Codex uses turn_id as the prompt, Cursor the first workspace root as cwd", () => {
  const c = mapEnvelope(
    envelope("codex", {
      hook_event_name: "Stop",
      session_id: "s",
      turn_id: "t",
      cwd: "/w",
      last_assistant_message: "Hi.",
    }),
  );
  assert.ok(c.ok && c.item.source.prompt_id === "t" && c.item.source.cwd === "/w");
  const k = mapEnvelope(
    envelope("cursor", {
      hook_event_name: "afterAgentResponse",
      conversation_id: "c",
      generation_id: "g",
      workspace_roots: ["/r"],
      text: "Hi.",
    }),
  );
  assert.ok(
    k.ok &&
      k.item.source.session_id === "c" &&
      k.item.source.prompt_id === "g" &&
      k.item.source.cwd === "/r",
  );
});

test("unknown agents and prototype keys are refused", () => {
  for (const agent of ["nope", "__proto__", "constructor", "toString"]) {
    const r = mapEnvelope(
      envelope(agent, { hook_event_name: "Stop", last_assistant_message: "x" }),
    );
    assert.equal(r.ok, false, agent);
  }
});

test("Claude Code ignores Cursor's replay of Claude hooks, Cursor ignores other events", () => {
  assert.equal(
    mapEnvelope(
      envelope("claude-code", {
        hook_event_name: "Stop",
        cursor_version: "3.2",
        last_assistant_message: "x",
      }),
    ).ok,
    false,
  );
  assert.equal(mapEnvelope(envelope("cursor", { hook_event_name: "stop", text: "x" })).ok, false);
});
