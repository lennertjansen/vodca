import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { after, before, test } from "node:test";
import type { ItemSummary, State } from "vodca-client";
import { type Stub, startStub } from "../packages/vodca/src/synth/stub-server.ts";
import { BIN, type Harness, startDaemon, waitFor } from "./harness.ts";
import { connectTestSink, type TestSink } from "./test-sink.ts";

// M6 exit check: five simultaneous hooks become five ordered items, playback is never interrupted.

let h: Harness;
let stub: Stub;
let sink: TestSink;
const chimes: number[] = [];

before(async () => {
  stub = await startStub({ secondsPerChar: 0.001 });
  h = await startDaemon(
    { ELEVENLABS_API_KEY: "test-key", VODCA_ELEVENLABS_BASE_URL: stub.url },
    [
      "[capture]",
      "auto_play = true",
      "[capture.sources.cursor]",
      "enabled = false",
      "[capture.sources.codex]",
      "auto_play = false",
      "chime = true",
      "[limits]",
      "max_queue = 3",
    ].join("\n"),
  );
  sink = await connectTestSink(h.socket);
  sink.client.onNotification((n) => {
    if (n.method === "chime") chimes.push(Date.now());
  });
  await sink.client.request("helper.report", { version: "test", accessibility: true, hotkeys: [] });
  await waitFor(async () => (await status()).sink.connected);
});
after(async () => {
  sink?.close();
  await h.stop();
  await stub.close();
});

const status = async () => JSON.parse((await h.runAsync(["status", "--json"])).stdout) as State;

async function inbox(): Promise<ItemSummary[]> {
  const c = await h.client();
  try {
    return (await c.request("inbox.list", { limit: 50 })) as ItemSummary[];
  } finally {
    c.close();
  }
}

/** Runs one hook process; resolves when it exits. */
function hook(agent: string, payload: object): Promise<number> {
  return new Promise((resolve) => {
    const p = spawn(BIN, ["hook", agent], { env: { ...process.env, VODCA_HOME: h.home } });
    p.on("close", (code) => resolve(code ?? -1));
    p.stdin.end(JSON.stringify(payload));
  });
}

const stop = (i: number) => ({
  hook_event_name: "Stop",
  session_id: `session-${i}`,
  prompt_id: `prompt-${i}`,
  cwd: "/tmp",
  last_assistant_message: `Reply number ${i} is here.`,
});

/** Lets the stream that is playing run to its end. */
async function finishCurrent(): Promise<void> {
  const id = await waitFor(async () => {
    const pb = (await status()).playback;
    const sid = [...sink.streams.entries()].find(([, s]) => !s.closed && s.ended)?.[0];
    return pb.status === "playing" || pb.status === "loading" ? sid : undefined;
  }, 5000);
  sink.advance(id, 10_000_000);
}

test("five simultaneous replies: one plays, the rest queue in capture order up to the cap", async () => {
  const codes = await Promise.all([0, 1, 2, 3, 4].map((i) => hook("claude-code", stop(i))));
  assert.deepEqual(codes, [0, 0, 0, 0, 0]);
  const items = await waitFor(async () => {
    const l = (await inbox()).filter((i) => i.agent === "claude-code");
    return l.length === 5 ? l : undefined;
  });
  const ids = new Set(items.map((i) => i.id));
  const s = await waitFor(async () => {
    const st = await status();
    return st.queue.length === 3 && st.playback.item_id ? st : undefined;
  });
  // One plays, three wait oldest first, one is past max_queue. Hooks fired in the same moment may
  // be picked up in any order, so which one plays first is not fixed; the queue order is.
  assert.ok(ids.has(s.playback.item_id ?? ""));
  assert.ok(s.queue.every((id) => ids.has(id) && id !== s.playback.item_id));
  assert.deepEqual(s.queue, [...s.queue].sort(), "queue in capture order");
  assert.equal(sink.streams.size, 1, "one stream: nothing preempted it");
  assert.ok(!sink.calls.includes("sink.flush"), "playback never interrupted");
});

test("a natural end starts the next queued reply", async () => {
  const first = (await status()).playback.item_id;
  await finishCurrent();
  const s = await waitFor(async () => {
    const st = await status();
    return st.playback.item_id !== first && st.playback.item_id ? st : undefined;
  });
  assert.equal(s.queue.length, 2);
  assert.equal(sink.streams.size, 2);
});

test("stop clears the queue and nothing starts after it", async () => {
  assert.equal((await h.runAsync(["stop"])).code, 0);
  const s = await status();
  assert.deepEqual(s.queue, []);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await status()).playback.status, "idle");
});

test("source rules: a disabled agent is dropped, a chime-only agent chimes and does not play", async () => {
  const streams = sink.streams.size;
  assert.equal(
    await hook("cursor", {
      hook_event_name: "afterAgentResponse",
      conversation_id: "c",
      text: "Hidden.",
    }),
    0,
  );
  assert.equal(
    await hook("codex", {
      hook_event_name: "Stop",
      session_id: "x",
      turn_id: "t",
      cwd: "/tmp",
      last_assistant_message: "Codex says hi.",
    }),
    0,
  );
  await waitFor(async () => (await inbox()).some((i) => i.agent === "codex"));
  await waitFor(async () => chimes.length === 1);
  const items = await inbox();
  assert.equal(items.filter((i) => i.agent === "cursor").length, 0, "cursor capture disabled");
  assert.equal(sink.streams.size, streams, "codex reply did not play");
  assert.equal((await status()).playback.status, "idle");
});
