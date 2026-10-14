import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Item } from "vodca-client";
import { silentLogger } from "../platform/log.ts";
import { FileSink } from "../sink/file-sink.ts";
import { SegmentCache } from "../synth/cache.ts";
import { FakeProvider } from "../synth/fake.ts";
import { ProviderError } from "../synth/provider.ts";
import { NoSinkError, PlaybackController } from "./playback.ts";
import { StateStore } from "./state.ts";

let dir: string;
before(() => {
  dir = mkdtempSync(join(tmpdir(), "vodca-pb-"));
});
after(() => rmSync(dir, { recursive: true, force: true }));

const sentence = "This is one sentence of roughly fifty characters. ";
const distinct = (n: number) =>
  Array.from(
    { length: n },
    (_, i) => `Sentence number ${i} says something slightly different each time. `,
  ).join("");
const item = (text: string, id = "01ITEM"): Item => ({
  id,
  kind: "reply",
  agent: "claude-code",
  received_at: new Date().toISOString(),
  text,
  text_hash: "h",
  source: { session_id: null, prompt_id: null, cwd: null, host: null, app_bundle_id: null },
});

function setup(opts: { provider?: FakeProvider; noSink?: boolean; cacheDir?: string } = {}) {
  const state = new StateStore();
  const provider = opts.provider ?? new FakeProvider({ secondsPerChar: 0.01 });
  const sink = new FileSink();
  const sinkOrNull: FileSink | null = opts.noSink ? null : sink;
  const cache = new SegmentCache(opts.cacheDir ?? mkdtempSync(join(dir, "cache-")));
  const usagePath = join(dir, `usage-${Math.random().toString(36).slice(2)}.jsonl`);
  const ctl = new PlaybackController({
    state,
    log: silentLogger,
    cache,
    usagePath,
    provider: () => provider,
    sink: () => sinkOrNull,
    voice: () => "v",
    model: () => "m",
  });
  return { state, provider, sink, cache, ctl, usagePath };
}

const settle = () => new Promise((r) => setTimeout(r, 30));

/** Poll until the condition holds; timing-independent on slow machines. */
async function until(cond: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 5));
  }
}

test("play without a sink fails with NoSinkError", async () => {
  const { ctl } = setup({ noSink: true });
  await assert.rejects(ctl.play(item("hello")), NoSinkError);
});

test("play streams segment 0, prefetches 1, then gates on the playhead", async () => {
  const text = distinct(60); // ~4000 chars, 7 segments
  const { ctl, provider, sink, state } = setup();
  await ctl.play(item(text));
  await until(() => provider.requests.length >= 2 && (ctl.current()?.segments[1] ?? null) !== null);
  await settle();
  assert.equal(state.get().playback.status, "playing");
  assert.equal(provider.requests.length, 2, "segment 0 and 1 synthesized, 2 waits for playhead");
  const s = ctl.current();
  assert.ok(s);
  // advance into segment 1: segment 2 may now be produced
  sink.advance(s.id, 40_000);
  await until(() => provider.requests.length >= 3);
  assert.equal(state.get().playback.segment, 1);
  assert.equal(provider.requests.length, 3);
  assert.equal(provider.requests[1]?.previousText?.length, 300);
  assert.ok(provider.requests[1]?.nextText);
});

test("stop early leaves later segments unsynthesized, replay comes from cache", async () => {
  const text = distinct(60);
  const cacheDir = mkdtempSync(join(dir, "cache-"));
  const first = setup({ cacheDir });
  await first.ctl.play(item(text));
  await until(() => (first.ctl.current()?.segments[1] ?? null) !== null);
  await settle();
  await first.ctl.stop();
  assert.equal(first.provider.requests.length, 2);
  assert.equal(first.state.get().playback.status, "idle");
  assert.ok(first.sink.calls.includes(`close ${first.sink.calls[0]?.split(" ")[1]}`));

  const second = setup({ cacheDir });
  await second.ctl.play(item(text));
  await until(() => (second.ctl.current()?.segments[1] ?? null) !== null);
  assert.equal(second.provider.requests.length, 0, "first two segments came from cache");
  const ledger = readFileSync(first.usagePath, "utf8").trim().split("\n");
  assert.equal(ledger.length, 2);
  assert.equal(JSON.parse(ledger[0] ?? "{}").status, "ok");
});

test("pause, resume, toggle, ended, position mapping to code points", async () => {
  const { ctl, sink, state } = setup();
  await ctl.play(item("Short reply here. Second sentence."));
  await settle();
  const s = ctl.current();
  assert.ok(s);
  await ctl.pause();
  assert.equal(state.get().playback.status, "paused");
  assert.equal(state.get().playback.paused_reason, "user");
  await ctl.toggle();
  assert.equal(state.get().playback.status, "playing");
  sink.advance(s.id, 100);
  assert.ok(state.get().playback.offset_cp > 0, "offset advanced with position");
  assert.equal(state.get().playback.frame, 2400);
  sink.advance(s.id, 10_000);
  await settle();
  assert.equal(state.get().playback.status, "ended");
  assert.equal(ctl.current(), null);
});

test("device loss pauses with reason device and never resumes by itself", async () => {
  const { ctl, sink, state } = setup();
  await ctl.play(item("Some text to play."));
  await settle();
  const s = ctl.current();
  assert.ok(s);
  sink.deviceLost(s.id);
  assert.equal(state.get().playback.status, "paused");
  assert.equal(state.get().playback.paused_reason, "device");
  sink.advance(s.id, 5000);
  assert.equal(state.get().playback.status, "paused");
});

test("provider auth failure lands in error state with the code", async () => {
  const provider = new FakeProvider({ onRequest: () => new ProviderError("auth", "bad key", 401) });
  const { ctl, state } = setup({ provider });
  await ctl.play(item("Anything."));
  await settle();
  assert.equal(state.get().playback.status, "error");
  assert.equal(state.get().playback.error?.code, "provider_auth");
});

test("a new play replaces the current one", async () => {
  const { ctl, sink, state } = setup();
  await ctl.play(item(sentence.repeat(10), "01A"));
  await settle();
  const first = ctl.current();
  await ctl.play(item("Second item.", "01B"));
  await settle();
  assert.ok(first && sink.calls.includes(`close ${first.id}`));
  assert.equal(state.get().playback.item_id, "01B");
  assert.equal(state.get().playback.status, "playing");
});

test("seek backwards refeeds from the target without new requests, forward into unsynthesized text synthesizes", async () => {
  const text = distinct(60);
  const { ctl, provider, sink, state } = setup();
  await ctl.play(item(text));
  await until(() => (ctl.current()?.segments[1] ?? null) !== null);
  const s = ctl.current();
  assert.ok(s);
  sink.advance(s.id, 5000); // into segment 0
  await settle();
  const before = provider.requests.length;
  await ctl.seek({ bySeconds: -2 });
  await settle();
  assert.equal(provider.requests.length, before, "rewind is free");
  assert.ok(sink.calls.includes(`flush ${s.id}`));
  assert.equal(state.get().playback.segment, 0);
  await ctl.seek({ segment: 5 });
  await until(() => provider.requests.length > before);
  assert.ok(provider.requests.length > before, "jumping ahead synthesizes the target segment");
  assert.equal(provider.requests.at(-1)?.text.startsWith("Sentence number"), true);
  assert.equal(state.get().playback.segment, 5);
});

test("rate forwards to the sink and lands in state", async () => {
  const { ctl, sink, state } = setup();
  await ctl.play(item("Rate test sentence."));
  await settle();
  await ctl.rate(1.5);
  assert.equal(state.get().playback.rate, 1.5);
  assert.ok(sink.calls.some((c) => c.startsWith("rate ") && c.endsWith(" 1.5")));
});

test("speed steps up and down through the list and sticks across items", async () => {
  const { ctl, sink, state } = setup();
  const steps = [1, 1.1, 1.25, 1.4];
  await ctl.play(item("First item."));
  await settle();
  assert.equal(await ctl.step(1, steps), 1.1);
  assert.equal(await ctl.step(1, steps), 1.25);
  assert.equal(await ctl.step(1, steps), 1.4);
  assert.equal(await ctl.step(1, steps), 1.4, "clamped at the top");
  assert.equal(await ctl.step(-1, steps), 1.25);
  await ctl.play(item("Second item.", "01SECOND"));
  await settle();
  const s = ctl.current();
  assert.ok(s);
  assert.ok(sink.calls.includes(`rate ${s.id} 1.25`), "new stream starts at the chosen speed");
  assert.equal(state.get().playback.rate, 1.25);
  await ctl.stop();
  assert.equal(state.get().playback.rate, 1.25, "idle state keeps the speed");
  await ctl.rate(1.5);
  assert.equal(await ctl.step(1, steps), 1.5, "above the list, up is a no-op");
  assert.equal(await ctl.step(-1, steps), 1.4);
  await ctl.rate(0.8);
  assert.equal(await ctl.step(-1, steps), 0.8, "below the list, down is a no-op");
});
