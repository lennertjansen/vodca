import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Anchor, Item, Position } from "vodca-client";
import { silentLogger } from "../platform/log.ts";
import { FileSink } from "../sink/file-sink.ts";
import { buildScript } from "../speech/script.ts";
import { SegmentCache } from "../synth/cache.ts";
import { FakeProvider } from "../synth/fake.ts";
import { ProviderError, type SynthChunk } from "../synth/provider.ts";
import { NoSinkError, PlaybackController, RestartingError } from "./playback.ts";
import { StateStore } from "./state.ts";
import { Synthesizer } from "./synthesizer.ts";
import { usageTotals } from "./usage.ts";

let dir: string;
before(() => {
  dir = mkdtempSync(join(tmpdir(), "vodca-pb-"));
});
after(() => rmSync(dir, { recursive: true, force: true }));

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

interface SetupOptions {
  provider?: FakeProvider;
  noSink?: boolean;
  cacheDir?: string;
  budget?: number;
  maxChars?: number;
  retryDelaysMs?: number[];
}

function setup(opts: SetupOptions = {}) {
  const state = new StateStore();
  const provider = opts.provider ?? new FakeProvider({ secondsPerChar: 0.01 });
  let sink: FileSink | null = opts.noSink ? null : new FileSink();
  const usagePath = join(dir, `usage-${Math.random().toString(36).slice(2)}.jsonl`);
  const items = new Map<string, Item>();
  const anchors = new Map<string, Anchor | null>();
  const positions: Position[] = [];
  const synth = new Synthesizer({
    cache: new SegmentCache(opts.cacheDir ?? mkdtempSync(join(dir, "cache-"))),
    log: silentLogger,
    usagePath,
    onUsage: () => state.update((s) => ({ ...s, usage: usageTotals(usagePath) })),
    provider: () => provider,
    voice: () => "v",
    model: () => "m",
    dailyBudget: () => opts.budget ?? 0,
    usage: () => state.get().usage,
    retryDelaysMs: opts.retryDelaysMs ?? [5, 5, 5, 5],
  });
  const ctl = new PlaybackController({
    state,
    log: silentLogger,
    synth,
    sink: () => sink,
    getItem: (id) => items.get(id),
    scriptOf: (item) => buildScript(item.text, { maxChars: opts.maxChars ?? 20000 }),
    onPosition: (p) => positions.push(p),
    persistAnchor: (id, a) => anchors.set(id, a),
    anchorPersistMs: 0,
  });
  const play = (i: Item, from?: Anchor) => {
    items.set(i.id, i);
    return ctl.play(i, from);
  };
  return {
    state,
    provider,
    synth,
    get sink() {
      return sink as FileSink;
    },
    setSink: (s: FileSink | null) => {
      sink = s;
    },
    ctl,
    play,
    usagePath,
    anchors,
    positions,
  };
}

async function until(cond: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 5));
  }
}
const settle = () => new Promise((r) => setTimeout(r, 40));

/** Advance in small steps so backpressure keeps feeding, until the condition holds. */
async function playUntil(
  t: ReturnType<typeof setup>,
  cond: () => boolean,
  stepMs = 500,
  max = 600,
) {
  for (let i = 0; i < max && !cond(); i++) {
    t.sink.advance(streamId(t), stepMs);
    await new Promise((r) => setTimeout(r, 2));
  }
  assert.ok(cond(), "condition not reached while playing");
}
const streamId = (t: ReturnType<typeof setup>) => t.ctl.current()?.id ?? "";

test("play without a sink fails with NoSinkError", async () => {
  const t = setup({ noSink: true });
  await assert.rejects(t.play(item("hello")), NoSinkError);
});

test("synthesizes the playing segment and one ahead, and no further until the playhead moves", async () => {
  const t = setup();
  await t.play(item(distinct(60)));
  await until(() => t.provider.requests.length >= 2);
  await settle();
  assert.equal(t.provider.requests.length, 2);
  // Advance in small steps so the 3 s backpressure keeps feeding; segment 2 starts once segment 1 plays.
  for (let i = 0; i < 400 && t.provider.requests.length < 3; i++) {
    t.sink.advance(streamId(t), 500);
    await new Promise((r) => setTimeout(r, 2));
  }
  assert.equal(t.provider.requests.length, 3);
  assert.equal(t.provider.requests[1]?.previousText?.length, 300);
  assert.ok(t.provider.requests[1]?.nextText);
});

test("at most 3 s of audio is queued ahead of the reported position", async () => {
  const t = setup();
  await t.play(item(distinct(60)));
  await until(() => (t.sink.streams.get(streamId(t))?.queuedEnd ?? 0) > 0);
  await settle();
  assert.ok(
    t.sink.queuedAhead(streamId(t)) <= 24000 * 3,
    `queued ${t.sink.queuedAhead(streamId(t))}`,
  );
  t.sink.advance(streamId(t), 1000);
  await settle();
  assert.ok(t.sink.queuedAhead(streamId(t)) <= 24000 * 3);
  assert.ok(t.sink.queuedAhead(streamId(t)) > 24000 * 2, "refilled after the position moved");
});

test("concurrent replacements leave exactly one open stream and stop closes it", async () => {
  const t = setup();
  await t.play(item(distinct(5), "01A"));
  await Promise.all([t.play(item("Second.", "01B")), t.play(item("Third.", "01C"))]);
  await t.ctl.stop();
  assert.equal(t.sink.streams.size, 0, "every stream closed");
  assert.equal(t.state.get().playback.status, "idle");
});

test("stop after ended, and stop with no session, both end idle", async () => {
  const t = setup();
  await t.play(item("Short."));
  await until(() => t.sink.streams.get(streamId(t))?.ended === true);
  t.sink.advance(streamId(t), 10_000);
  await until(() => t.state.get().playback.status === "ended");
  await t.ctl.stop();
  assert.equal(t.state.get().playback.status, "idle");
});

test("positions publish segment frame and item offset, and persist the anchor", async () => {
  const t = setup();
  await t.play(item("**Bold** start. Then a second sentence."));
  await until(() => (t.sink.streams.get(streamId(t))?.queuedEnd ?? 0) > 0);
  t.sink.advance(streamId(t), 100);
  await until(() => t.positions.length > 0);
  const p = t.positions.at(-1);
  assert.ok(p);
  assert.equal(p.frame, 2400);
  assert.ok(p.offset_cp >= 2, "item offset skips the ** markers");
  assert.equal(t.state.get().playback.offset_cp, p.offset_cp);
  assert.ok(t.anchors.get("01ITEM"));
});

test("device loss pauses; nothing resumes until the user does, then audio is fed again from the anchor", async () => {
  const t = setup();
  await t.play(item(distinct(3)));
  await until(() => (t.sink.streams.get(streamId(t))?.queuedEnd ?? 0) > 0);
  t.sink.advance(streamId(t), 500);
  t.sink.deviceLost(streamId(t));
  await settle();
  assert.equal(t.state.get().playback.paused_reason, "device");
  t.sink.advance(streamId(t), 5000);
  assert.equal(t.state.get().playback.status, "paused");
  const before = t.sink.calls.filter((c) => c.startsWith("first-enqueue")).length;
  await t.ctl.resume();
  await settle();
  assert.ok(
    t.sink.calls.filter((c) => c.startsWith("first-enqueue")).length > before,
    "refed after resume",
  );
  assert.notEqual(t.state.get().playback.status, "paused");
});

test("sink reconnect: resume replays from the anchor on the new sink", async () => {
  const t = setup();
  await t.play(item(distinct(3)));
  await until(() => (t.sink.streams.get(streamId(t))?.queuedEnd ?? 0) > 0);
  t.sink.advance(streamId(t), 1000);
  await settle();
  const old = t.sink;
  old.disconnect();
  await settle();
  assert.equal(t.state.get().playback.paused_reason, "device");
  const fresh = new FileSink();
  t.setSink(fresh);
  await t.ctl.resume();
  await until(() => fresh.calls.some((c) => c.startsWith("first-enqueue")));
  assert.ok(t.state.get().playback.offset_cp > 0, "resumed past the start");
});

test("transient provider errors retry before any audio; auth does not retry, resume tries again", async () => {
  let n = 0;
  const flaky = new FakeProvider({
    secondsPerChar: 0.01,
    onRequest: () => (n++ < 2 ? new ProviderError("error", "503", 503) : undefined),
  });
  const t = setup({ provider: flaky });
  await t.play(item("Retry me."));
  await until(() => t.state.get().playback.status === "playing");
  assert.equal(flaky.requests.length, 3);

  let m = 0;
  const auth = new FakeProvider({
    onRequest: () => (m++ === 0 ? new ProviderError("auth", "bad key", 401) : undefined),
  });
  const u = setup({ provider: auth });
  await u.play(item("Auth fails once."));
  await until(() => u.state.get().playback.status === "error");
  assert.equal(u.state.get().playback.error?.code, "provider_auth");
  assert.equal(auth.requests.length, 1);
  await u.ctl.resume();
  await until(() => auth.requests.length === 2);
  await until(() => u.state.get().playback.status !== "error");
  assert.equal(u.state.get().playback.error, null);
});

test("daily budget stops synthesis before the request, max chars caps the item", async () => {
  const t = setup({ budget: 10 });
  await t.play(item("This sentence is longer than ten characters."));
  await until(() => t.state.get().playback.status === "error");
  assert.equal(t.state.get().playback.error?.code, "budget_exceeded");
  assert.equal(t.provider.requests.length, 0);

  const u = setup({ maxChars: 700 });
  await u.play(item(distinct(60)));
  for (let i = 0; i < 400 && !u.sink.streams.get(streamId(u))?.ended; i++) {
    u.sink.advance(streamId(u), 500);
    await new Promise((r) => setTimeout(r, 2));
  }
  assert.ok(u.provider.requests.length <= 2, `requests ${u.provider.requests.length}`);
});

test("a needed request survives stop and is reused; replay comes from cache", async () => {
  const cacheDir = mkdtempSync(join(dir, "cache-"));
  const a = setup({ cacheDir });
  const it = item(distinct(60));
  await a.play(it);
  await until(() => a.provider.requests.length >= 2);
  await a.ctl.stop();
  // Both requests keep running after stop; wait for them to land in the cache.
  await until(() => {
    try {
      return readFileSync(a.usagePath, "utf8").trim().split("\n").length >= 2;
    } catch {
      return false;
    }
  });
  const ledger = readFileSync(a.usagePath, "utf8").trim().split("\n");
  assert.ok(
    ledger.every((l) => JSON.parse(l).status === "ok"),
    "requests finished instead of being aborted",
  );
  const b = setup({ cacheDir });
  await b.play(it);
  await until(() => (b.sink.streams.get(streamId(b))?.queuedEnd ?? 0) > 0);
  assert.equal(b.provider.requests.length, 0);
});

test("pause and resume by the user go through the sink", async () => {
  const t = setup();
  await t.play(item("Pause me please."));
  await until(() => t.state.get().playback.status === "playing");
  await t.ctl.pause();
  assert.equal(t.state.get().playback.paused_reason, "user");
  await t.ctl.toggle();
  assert.equal(t.state.get().playback.status, "playing");
});

test("seek ahead into unsynthesized text, back, then forward: positions map to the audio actually playing", async () => {
  const t = setup();
  const it = item(distinct(80));
  await t.play(it);
  await until(() => t.provider.requests.length >= 2);
  await t.ctl.seek({ segment: 5 });
  await playUntil(
    t,
    () => t.state.get().playback.segment === 5 && t.state.get().playback.frame > 0,
    100,
  );
  await t.ctl.seek({ segment: 0 });
  await playUntil(t, () => t.state.get().playback.segment === 1, 500);
  const p = t.state.get().playback;
  const seg1 = t.ctl.current()?.script.segments[1];
  assert.ok(seg1);
  assert.ok(
    p.offset_cp >= seg1.src_start && p.offset_cp < seg1.src_end,
    "offset belongs to segment 1",
  );
});

test("a backward seek never requests a segment that is still in flight again", async () => {
  const slow = new FakeProvider({ secondsPerChar: 0.01, chunkMs: 100 });
  const t = setup({ provider: slow });
  await t.play(item(distinct(80)));
  await until(() => slow.requests.length >= 2);
  await t.ctl.seek({ segment: 0 });
  await settle();
  const texts = slow.requests.map((r) => r.text.slice(0, 20));
  assert.equal(new Set(texts).size, texts.length, `duplicate requests: ${texts.join(" | ")}`);
});

test("an offset seek into an unsynthesized segment lands at the requested offset", async () => {
  const t = setup();
  await t.play(item(distinct(80)));
  await until(() => t.provider.requests.length >= 2);
  const seg = t.ctl.current()?.script.segments[4];
  assert.ok(seg);
  const target = seg.src_start + 120;
  await t.ctl.seek({ segment: 4, offsetCp: target });
  await playUntil(t, () => t.state.get().playback.segment === 4 && t.positions.length > 0, 50);
  const off = t.state.get().playback.offset_cp;
  assert.ok(off >= target - 5 && off <= target + 40, `offset ${off}, target ${target}`);
});

test("seconds seeks are exact inside synthesized audio and approximate past it", async () => {
  const t = setup();
  await t.play(item(distinct(80)));
  await playUntil(t, () => t.state.get().playback.frame >= 24000 * 3, 250);
  const before = t.state.get().playback.frame;
  const r = await t.ctl.seek({ bySeconds: -2 });
  assert.equal(r.approximate, false);
  assert.ok(
    Math.abs(t.state.get().playback.frame - (before - 48000)) <= 2400,
    "state reports the target right away",
  );
  const seen = t.positions.length;
  await playUntil(t, () => t.positions.length > seen, 10);
  assert.ok(
    Math.abs(t.state.get().playback.frame - (before - 48000)) <= 2400 * 3,
    "about 2 s back",
  );
  const far = await t.ctl.seek({ bySeconds: 600 });
  assert.equal(far.approximate, true);
});

test("speed change refeeds from the sink's exact frame and sticks for the next item", async () => {
  const t = setup();
  await t.play(item(distinct(10)));
  await playUntil(t, () => t.state.get().playback.frame >= 12000, 100);
  const firsts = () => t.sink.calls.filter((c) => c.startsWith("first-enqueue")).length;
  const n = firsts();
  await t.ctl.rate(1.25);
  await until(() => firsts() > n);
  const last = t.sink.calls.filter((c) => c.startsWith("first-enqueue")).at(-1) ?? "";
  const refedAt = Number(last.split(" ").at(-1));
  assert.ok(refedAt >= 12000, `refed from ${refedAt}`);
  assert.equal(t.state.get().playback.rate, 1.25);
  await t.play(item("Next item.", "01NEXT"));
  assert.ok(
    t.sink.calls.some((c) => c.startsWith("rate ") && c.endsWith(" 1.25") && c.includes("01NEXT")),
  );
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

test("budget: concurrent segments share one reservation pool, never both admitted", async () => {
  const t = setup({ budget: 640 });
  await t.play(item(distinct(60)));
  await until(() => t.provider.requests.length >= 1);
  await settle();
  // Segment 0 (~600 chars) fits, segment 1 would overspend: only one request is ever made.
  await playUntil(t, () => t.state.get().playback.error?.code === "budget_exceeded", 500);
  assert.equal(t.provider.requests.length, 1);
  assert.ok(t.state.get().usage.chars_today <= 640);
});

test("provider attempts run one at a time", async () => {
  let live = 0;
  let maxLive = 0;
  const provider = new FakeProvider({ secondsPerChar: 0.01, chunkMs: 100 });
  const orig = provider.synthesize.bind(provider);
  provider.synthesize = (req) => {
    live++;
    maxLive = Math.max(maxLive, live);
    const s = orig(req);
    const iter = s[Symbol.asyncIterator].bind(s);
    s[Symbol.asyncIterator] = () => {
      const it = iter();
      return {
        next: async () => {
          const r = await it.next();
          if (r.done) live--;
          return r;
        },
        return: it.return?.bind(it),
      } as AsyncIterator<SynthChunk>;
    };
    return s;
  };
  const t = setup({ provider });
  await t.play(item(distinct(60)));
  await playUntil(t, () => provider.requests.length >= 3, 500);
  assert.equal(maxLive, 1);
});

test("a mid-stream failure anchors at the last sentence actually heard and drops queued audio", async () => {
  let n = 0;
  const provider = new FakeProvider({
    secondsPerChar: 0.01,
    chunkMs: 100,
    failAfterChunks: () => (n++ === 0 ? 8 : undefined),
  });
  const t = setup({ provider });
  await t.play(
    item("First sentence here. Second sentence here. Third sentence remains. Fourth one too."),
  );
  await until(() => t.state.get().playback.status === "error");
  // The playhead never advanced: recovery must start at the very first sentence.
  assert.equal(t.anchors.get("01ITEM")?.text_cp, 0);
  assert.ok(
    t.sink.calls.some((c) => c.startsWith("flush ")),
    "queued audio dropped",
  );
  await t.ctl.resume();
  await until(() => provider.requests.length === 2);
  assert.equal(provider.requests[1]?.text.startsWith("First sentence"), true);
});

test("shutdown during a retry backoff starts no further request", async () => {
  let n = 0;
  const provider = new FakeProvider({
    onRequest: () => (n++ === 0 ? new ProviderError("error", "503", 503) : undefined),
  });
  const t = setup({ provider, retryDelaysMs: [200, 200, 200, 200] });
  await t.play(item("Will fail once then shut down."));
  await until(() => provider.requests.length === 1);
  await new Promise((r) => setTimeout(r, 20));
  await t.synth.shutdown();
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(provider.requests.length, 1);
});

test("stepping down from 1.1 reaches 1 even when the sink reports speed as a 32-bit float", async () => {
  const t = setup();
  await t.play(item(distinct(10)));
  await until(() => (t.sink.streams.get(streamId(t))?.queuedEnd ?? 0) > 0);
  await t.ctl.step(1, [1, 1.1, 1.25, 1.4]);
  assert.equal(t.state.get().playback.rate, 1.1);
  // The helper reports positions with its Float speed.
  const s = t.ctl.current();
  assert.ok(s);
  await until(() => s.ranges.length > 0);
  t.sink.emit("position", {
    streamId: s.id,
    frame: s.feedStart + 10,
    rate: Math.fround(1.1),
    at: Date.now(),
  });
  assert.equal(t.state.get().playback.rate, 1.1, "positions never overwrite the chosen speed");
  assert.equal(await t.ctl.step(-1, [1, 1.1, 1.25, 1.4]), 1);
});

test("review 15: retire waits for a play in progress, and no play starts after it", async () => {
  const t = setup();
  const it = item("retire me");
  const playing = t.play(it);
  // Asked while that play is still in the queue: it runs first, so this is a no.
  assert.equal(await t.ctl.retire(), false);
  await playing;
  await t.ctl.stop();
  assert.equal(await t.ctl.retire(), true);
  await assert.rejects(t.play(it), RestartingError);
});

test("toggle waits for an in-flight play and never interrupts it with a fallback", async () => {
  const t = setup();
  const a = item("first item", "01A");
  const b = item("fallback reply", "01B");
  const p = t.play(a);
  // Toggle arrives while play(a) is queued: it must pause a, not start b.
  const toggled = t.ctl.toggle(() => ({ item: b }));
  await p;
  assert.equal(await toggled, "paused");
  assert.equal(t.state.get().playback.item_id, "01A");
  assert.equal(t.state.get().playback.status, "paused");
});

test("rapid double toggle while idle starts once and then pauses", async () => {
  const t = setup();
  const reply = item("reply text", "01R");
  const first = t.ctl.toggle(() => ({ item: reply }));
  const second = t.ctl.toggle(() => ({ item: reply }));
  assert.equal(await first, "started");
  assert.equal(await second, "paused");
  assert.equal(t.state.get().playback.item_id, "01R");
  assert.equal(t.state.get().playback.status, "paused");
});

test("permanent 4xx provider errors are not retried", async () => {
  const provider = new FakeProvider({
    onRequest: () => new ProviderError("error", "elevenlabs 404: voice not found", 404, true),
  });
  const t = setup({ provider, retryDelaysMs: [5, 5, 5, 5] });
  await t.play(item("Bad voice id."));
  await until(() => t.state.get().playback.status === "error");
  assert.equal(provider.requests.length, 1);
});
