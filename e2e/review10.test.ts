import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { after, test } from "node:test";
import type { State } from "vodca-client";
import { type Stub, startStub } from "../packages/vodca/src/synth/stub-server.ts";
import { BIN, type Harness, startDaemon, waitFor } from "./harness.ts";
import { connectTestSink, type TestSink } from "./test-sink.ts";

// Review 10 (PR #9) regressions: auto-play never preempts, only a natural end advances the queue,
// and items with nothing to say never stall it.

const open: { h: Harness; stub: Stub; sink: TestSink }[] = [];
after(async () => {
  for (const o of open) {
    o.sink.close();
    await o.h.stop();
    await o.stub.close();
  }
});

async function boot() {
  const stub = await startStub({ secondsPerChar: 0.001 });
  const h = await startDaemon(
    { ELEVENLABS_API_KEY: "test-key", VODCA_ELEVENLABS_BASE_URL: stub.url },
    "[capture]\nauto_play = true\n",
  );
  const sink = await connectTestSink(h.socket);
  const status = async () => JSON.parse((await h.runAsync(["status", "--json"])).stdout) as State;
  await waitFor(async () => (await status()).sink.connected);
  const o = { h, stub, sink, status };
  open.push(o);
  return o;
}

function hook(h: Harness, i: number | string, text: string): Promise<number> {
  return new Promise((resolve) => {
    const p = spawn(BIN, ["hook", "claude-code"], { env: { ...process.env, VODCA_HOME: h.home } });
    p.on("close", (code) => resolve(code ?? -1));
    p.stdin.end(
      JSON.stringify({
        hook_event_name: "Stop",
        session_id: `s-${i}`,
        prompt_id: `p-${i}`,
        cwd: "/tmp",
        last_assistant_message: text,
      }),
    );
  });
}

test("1: a reply captured while a manual play is still starting queues instead of replacing it", async () => {
  const { h, sink, status } = await boot();
  sink.setDelay?.(400);
  const say = h.runAsync(["say", "The user asked for this one."]);
  // The manual stream is opening but its acknowledgement is held: status is not loading yet.
  await waitFor(async () => sink.calls.includes("sink.open"), 5000);
  assert.equal(await hook(h, 1, "An agent reply that must wait."), 0);
  const r = await say;
  assert.equal(r.code, 0, r.stderr);
  const s = await waitFor(async () => {
    const st = await status();
    return st.queue.length === 1 ? st : undefined;
  }, 8000);
  sink.setDelay?.(0);
  assert.equal(sink.streams.size, 1, "only the user's stream was opened");
  assert.ok(
    !sink.calls.includes("sink.flush") && !sink.calls.includes("sink.close"),
    sink.calls.join(","),
  );
  assert.notEqual(s.playback.item_id, s.queue[0], "the reply waits, the user's item plays");
});

test("2: seeking past the end does not start the next queued reply", async () => {
  const { h, stub, status } = await boot();
  assert.equal(await hook(h, "a", "First reply, short."), 0);
  const first = await waitFor(async () => (await status()).playback.item_id ?? undefined);
  assert.equal(await hook(h, "b", "Second reply, queued."), 0);
  await waitFor(async () => (await status()).queue.length === 1);
  await waitFor(async () => stub.requests.length >= 1);
  assert.equal((await h.runAsync(["seek", "+100"])).code, 0);
  await waitFor(async () => (await status()).playback.status === "ended");
  await new Promise((r) => setTimeout(r, 300));
  const s = await status();
  assert.equal(s.playback.item_id, first, "still on the first item");
  assert.equal(s.queue.length, 1, "queue kept");
});

test("3: queued replies with nothing to say are skipped, the next playable one starts", async () => {
  const { h, sink, status } = await boot();
  assert.equal(await hook(h, "x", "A normal reply to start with."), 0);
  const first = await waitFor(async () => (await status()).playback.item_id ?? undefined);
  for (const i of [1, 2, 3]) assert.equal(await hook(h, `code-${i}`, "```sh\nmake build\n```"), 0);
  assert.equal(await hook(h, "y", "The last reply, after three code-only ones."), 0);
  await waitFor(async () => (await status()).queue.length === 4);
  // Let the first finish on its own.
  const sid = await waitFor(
    async () => [...sink.streams.entries()].find(([, s]) => s.ended && !s.closed)?.[0],
    5000,
  );
  sink.advance(sid, 10_000_000);
  const s = await waitFor(async () => {
    const st = await status();
    return st.playback.item_id !== first && st.queue.length === 0 && st.playback.status !== "ended"
      ? st
      : undefined;
  }, 5000);
  assert.equal(sink.streams.size, 2, "the code-only replies opened no stream");
  assert.ok(s.playback.item_id);
});
