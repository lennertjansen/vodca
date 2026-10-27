import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { State } from "vodca-client";
import { type Stub, startStub } from "../packages/vodca/src/synth/stub-server.ts";
import { fixture, type Harness, startDaemon, waitFor } from "./harness.ts";
import { connectTestSink, type TestSink } from "./test-sink.ts";

let h: Harness;
let stub: Stub;
let sink: TestSink;
before(async () => {
  stub = await startStub({ secondsPerChar: 0.01 });
  h = await startDaemon({ ELEVENLABS_API_KEY: "test-key", VODCA_ELEVENLABS_BASE_URL: stub.url });
});
after(async () => {
  sink?.close();
  await h.stop();
  await stub.close();
});

const status = async () => JSON.parse((await h.runAsync(["status", "--json"])).stdout) as State;

test("play with no sink connected fails cleanly", async () => {
  h.run(["hook", "claude-code"], fixture("hooks/claude-code/stop-ghostty.json"));
  // The daemon picks the spool file up through its watcher; wait for the item before playing.
  await waitFor(async () => (await status()).latest_item_id !== null);
  const r = h.run(["play"]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /no audio sink/);
});

test("helper registers as sink, play latest streams the reply through the stub provider", async () => {
  sink = await connectTestSink(h.socket);
  await waitFor(async () => (await status()).sink.connected);
  const r = await h.runAsync(["play"]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^playing 01/);
  const stream = await waitFor(async () => {
    const s = [...sink.streams.values()][0];
    return s?.ended ? s : undefined;
  });
  assert.ok(stream.frames > 0);
  assert.equal(stub.requests.length, 1, "short reply is one segment");
  assert.match(stub.requests[0]?.text ?? "", /^I moved the parser/);
  assert.doesNotMatch(stub.requests[0]?.text ?? "", /throw new Error/, "code block dropped");
  assert.equal((await status()).playback.status, "playing");
  const ledger = readFileSync(join(h.home, "usage.jsonl"), "utf8").trim().split("\n");
  assert.equal(JSON.parse(ledger[0] ?? "{}").status, "ok");
});

test("pause, toggle, stop through the CLI and positions reach state", async () => {
  const id = [...sink.streams.keys()][0];
  assert.ok(id);
  assert.match((await h.runAsync(["pause"])).stdout, /^playback\s+paused .*\(user\)/);
  assert.match((await h.runAsync(["toggle"])).stdout, /^playback\s+playing/);
  sink.advance(id, 2400);
  await waitFor(async () => (await status()).playback.frame === 2400);
  assert.ok((await status()).playback.offset_cp > 0);
  assert.match((await h.runAsync(["stop"])).stdout, /^playback\s+idle/);
  assert.ok(sink.calls.includes("sink.close"));
});

test("say speaks ad hoc text and replaying the same text costs no request", async () => {
  const before = stub.requests.length;
  const r = await h.runAsync(["say", "Hello from the command line."]);
  assert.equal(r.code, 0, r.stderr);
  await waitFor(async () => stub.requests.length === before + 1);
  assert.equal(stub.requests.at(-1)?.text, "Hello from the command line.");
  await waitFor(async () => [...sink.streams.values()].at(-1)?.ended);
  await h.runAsync(["stop"]);
  await h.runAsync(["say", "Hello from the command line."]);
  await waitFor(async () => [...sink.streams.values()].at(-1)?.ended);
  assert.equal(stub.requests.length, before + 1, "second play came from cache");
});

test("provider 401 lands in error state, visible in status", async () => {
  stub.setFault("401");
  await h.runAsync(["say", "This one will fail at the provider."]);
  await waitFor(async () => (await status()).playback.status === "error");
  assert.equal((await status()).playback.error?.code, "provider_auth");
});

test("sink disconnect while playing pauses with reason device", async () => {
  await h.runAsync(["say", "A reply long enough to still be playing when the helper disappears."]);
  await waitFor(async () => (await status()).playback.status === "playing");
  sink.close();
  await waitFor(async () => {
    const s = await status();
    return s.playback.status === "paused" && s.playback.paused_reason === "device";
  });
  assert.equal((await status()).sink.connected, false);
});

test("seek and rate through the CLI", async () => {
  sink = await connectTestSink(h.socket);
  await waitFor(async () => (await status()).sink.connected);
  const r = await h.runAsync([
    "say",
    "A reply with enough words to seek around in. One more sentence for good measure.",
  ]);
  assert.equal(r.code, 0, r.stderr);
  await waitFor(async () => [...sink.streams.values()].at(-1)?.ended);
  const id = [...sink.streams.keys()].at(-1);
  assert.ok(id);
  sink.advance(id, 12_000);
  await waitFor(async () => (await status()).playback.frame === 12_000);
  const seek = await h.runAsync(["seek", "-0.25"]);
  assert.equal(seek.code, 0, seek.stderr);
  assert.ok(sink.calls.includes("sink.flush"));
  const rate = await h.runAsync(["rate", "1.5"]);
  assert.match(rate.stdout, /rate 1\.5/);
  assert.equal((await h.runAsync(["rate", "9"])).code, 1);
  await h.runAsync(["stop"]);
});

test("hotkey RPCs: config, helper report, toggle from idle plays latest, speed steps", async () => {
  sink = await connectTestSink(h.socket);
  await waitFor(async () => (await status()).sink.connected);
  const hk = (await sink.client.request("hotkeys.get")) as {
    hotkeys: Record<string, string>;
    skip_seconds: number;
  };
  assert.equal(hk.hotkeys["speak_selection"], "ctrl+alt+cmd+s");
  assert.equal(hk.skip_seconds, 10);
  // M7: the player's settings, and the state and position stream it follows.
  const pc = (await sink.client.request("player.config")) as { show: string; rate_steps: number[] };
  assert.equal(pc.show, "auto");
  assert.deepEqual(pc.rate_steps, [1, 1.1, 1.25, 1.4]);
  await sink.client.request("helper.report", {
    version: "test",
    accessibility: false,
    hotkeys: [{ action: "speak_selection", chord: "ctrl+alt+cmd+s", ok: true, error: null }],
  });
  assert.equal((await status()).helper?.accessibility, false);
  const doctor = await h.runAsync(["doctor"]);
  assert.match(doctor.stdout, /FAIL\s+accessibility/);
  assert.match(doctor.stdout, /ok\s+hotkey speak_selection\s+ctrl\+alt\+cmd\+s/);
  await h.runAsync(["stop"]);
  await h.runAsync(["rate", "1"]);
  await sink.client.request("toggle");
  await waitFor(async () => (await status()).playback.status === "playing");
  await sink.client.request("rate.step", { direction: 1 });
  assert.equal((await status()).playback.rate, 1.1);
  await sink.client.request("rate.step", { direction: -1 });
  assert.equal((await status()).playback.rate, 1);
  await h.runAsync(["stop"]);
  sink.close();
  await waitFor(async () => (await status()).helper === null);
});
