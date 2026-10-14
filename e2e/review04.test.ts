import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { ItemWithScript, State } from "vodca-client";
import { connect } from "vodca-client";
import { type Stub, startStub } from "../packages/vodca/src/synth/stub-server.ts";
import { type Harness, startDaemon, waitFor } from "./harness.ts";
import { connectTestSink, type TestSink } from "./test-sink.ts";

let h: Harness;
let stub: Stub;
let sink: TestSink;
before(async () => {
  stub = await startStub({ secondsPerChar: 0.01 });
  h = await startDaemon(
    { ELEVENLABS_API_KEY: "test-key", VODCA_ELEVENLABS_BASE_URL: stub.url },
    "[limits]\ndaily_char_budget = 2000\n",
  );
  sink = await connectTestSink(h.socket);
});
after(async () => {
  sink?.close();
  await h.stop();
  await stub.close();
});

const status = async () => JSON.parse((await h.runAsync(["status", "--json"])).stdout) as State;
const lastStream = () => [...sink.streams.keys()].at(-1) ?? "";

test("say A, say B, say A speaks A each time", async () => {
  const ids: string[] = [];
  for (const t of ["Alpha text.", "Bravo text.", "Alpha text."]) {
    const r = await h.runAsync(["say", t]);
    assert.equal(r.code, 0, r.stderr);
    ids.push(r.stdout.trim().split(" ")[1] ?? "");
    await h.runAsync(["stop"]);
  }
  assert.equal(new Set(ids).size, 3, "three distinct items");
  const c = await h.client();
  const third = await c.request<ItemWithScript>("inbox.get", { id: ids[2] });
  c.close();
  assert.equal(third.text, "Alpha text.");
  assert.equal(third.script.segments[0]?.text, "Alpha text.");
  assert.ok(third.script.segments[0]?.spans.length);
});

test("a huge provider chunk is split into 100 ms frames before reaching the sink", async () => {
  stub.setFault("bigchunk");
  const r = await h.runAsync([
    "say",
    "This reply arrives from the provider as one enormous line of audio.",
  ]);
  assert.equal(r.code, 0, r.stderr);
  await waitFor(async () => (sink.streams.get(lastStream())?.frames ?? 0) > 0);
  assert.notEqual((await status()).playback.status, "error");
  assert.ok((sink.streams.get(lastStream())?.maxChunkBytes ?? 0) <= 4800);
  await h.runAsync(["stop"]);
});

test("subscribers receive position notifications with item offsets", async () => {
  const c = await connect(h.socket, { client: "test", version: "0" });
  const positions: { offset_cp: number; frame: number }[] = [];
  c.onNotification((n) => {
    if (n.method === "position") positions.push(n.params as { offset_cp: number; frame: number });
  });
  await c.request("subscribe");
  await h.runAsync(["say", "Positions should arrive while this plays."]);
  await waitFor(async () => (sink.streams.get(lastStream())?.frames ?? 0) > 2400);
  sink.advance(lastStream(), 2400);
  await waitFor(async () => positions.length > 0);
  assert.equal(positions.at(-1)?.frame, 2400);
  assert.ok((positions.at(-1)?.offset_cp ?? 0) > 0);
  c.close();
  await h.runAsync(["stop"]);
});

test("a one-off 500 is retried before any audio plays", async () => {
  const before = stub.requests.length;
  stub.setFault("500");
  const r = await h.runAsync(["say", "Recover from a transient server error."]);
  assert.equal(r.code, 0, r.stderr);
  await waitFor(async () => (sink.streams.get(lastStream())?.frames ?? 0) > 0, 5000);
  assert.equal(stub.requests.length, before + 2);
  assert.notEqual((await status()).playback.status, "error");
  await h.runAsync(["stop"]);
});

test("the daily budget from config blocks requests once reached, capture continues", async () => {
  const long = "Over budget now. ".repeat(150);
  await h.runAsync(["say", long]);
  await waitFor(async () => {
    sink.advance(lastStream(), 24000);
    return (await status()).playback.error?.code === "budget_exceeded";
  }, 8000);
  const s = await status();
  assert.ok(s.usage.chars_today <= 2000);
  await h.runAsync(["stop"]);
});

test("play accepts an explicit segment and item offset", async () => {
  const text = Array.from(
    { length: 40 },
    (_, i) => `Sentence number ${i} is here for the position test.`,
  ).join(" ");
  const r = await h.runAsync(["say", text]);
  assert.equal(r.code, 0, r.stderr);
  const id = r.stdout.trim().split(" ")[1] ?? "";
  await h.runAsync(["stop"]);
  const c = await h.client();
  const got = await c.request<ItemWithScript>("inbox.get", { id });
  const seg = got.script.segments[1];
  assert.ok(seg);
  const target = seg.src_start + 30;
  await c.request("play", { item: id, segment: 1, offset_cp: target });
  await waitFor(async () => (await status()).playback.item_id === id);
  const s = await status();
  assert.equal(s.playback.segment, 1);
  assert.ok(
    s.playback.offset_cp >= target - 2 && s.playback.offset_cp <= target + 40,
    `offset ${s.playback.offset_cp}`,
  );
  await assert.rejects(
    c.request("play", { item: id, segment: 99 }),
    (e: { code?: number }) => e.code === -32022,
  );
  c.close();
  await h.runAsync(["stop"]);
});
