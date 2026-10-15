import assert from "node:assert/strict";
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
  sink = await connectTestSink(h.socket);
});
after(async () => {
  sink?.close();
  await h.stop();
  await stub.close();
});

const status = async () => JSON.parse((await h.runAsync(["status", "--json"])).stdout) as State;
const reply = JSON.parse(
  fixture("hooks/claude-code/stop-ghostty.json"),
).last_assistant_message.trim() as string;

test("play/pause from idle plays the latest agent reply, never a spoken selection", async () => {
  h.run(["hook", "claude-code"], fixture("hooks/claude-code/stop-ghostty.json"));
  await waitFor(async () => (await status()).latest_item_id !== null);
  // A selection spoken after the reply becomes the newest inbox item.
  await sink.client.request("speak", {
    text: "A selection I read out loud.",
    source: { kind: "selection" },
  });
  await waitFor(async () => (await status()).playback.status === "playing");
  await sink.client.request("pause");
  // Paused selection: play/pause resumes it, it does not jump to the reply.
  await sink.client.request("toggle");
  await waitFor(async () => (await status()).playback.status !== "paused");
  assert.equal(stub.requests.at(-1)?.text, "A selection I read out loud.");
  // From idle: the latest reply.
  await h.runAsync(["stop"]);
  await sink.client.request("toggle");
  await waitFor(async () => stub.requests.at(-1)?.text.startsWith("I moved the parser") === true);
  await h.runAsync(["stop"]);
});

test("read latest replaces whatever plays and starts the reply from the beginning", async () => {
  await sink.client.request("speak", {
    text: "Something else is playing now.",
    source: { kind: "manual" },
  });
  await waitFor(async () => (await status()).playback.status === "playing");
  const r = (await sink.client.request("read_latest")) as { item_id: string };
  const s = await status();
  assert.equal(s.playback.item_id, r.item_id);
  assert.equal(s.playback.segment, 0);
  assert.equal(s.playback.offset_cp, 0);
  assert.ok(reply.startsWith("I moved the parser"));
  const cli = await h.runAsync(["read"]);
  assert.equal(cli.code, 0, cli.stderr);
  assert.match(cli.stdout, new RegExp(`^playing ${r.item_id}`));
  await h.runAsync(["stop"]);
});

test("play/pause resumes the reply where it was left even after a selection played in between", async () => {
  await h.runAsync(["stop"]);
  const r = (await sink.client.request("read_latest")) as { item_id: string };
  await waitFor(async () => [...sink.streams.values()].at(-1)?.frames !== undefined);
  const sid = [...sink.streams.keys()].at(-1) ?? "";
  await waitFor(async () => (sink.streams.get(sid)?.frames ?? 0) > 24000);
  sink.advance(sid, 24000);
  await waitFor(async () => (await status()).playback.offset_cp > 0);
  const heard = (await status()).playback.offset_cp;
  // A selection replaces the reply without a stop in between.
  await sink.client.request("speak", {
    text: "An interrupting selection.",
    source: { kind: "selection" },
  });
  await waitFor(async () => (await status()).playback.item_id !== r.item_id);
  await h.runAsync(["stop"]);
  await sink.client.request("toggle");
  await waitFor(async () => (await status()).playback.item_id === r.item_id);
  const s = await status();
  assert.ok(
    s.playback.offset_cp >= heard - 60 && s.playback.offset_cp > 0,
    `resumed at ${s.playback.offset_cp}, heard ${heard}`,
  );
  await h.runAsync(["stop"]);
});

test("three quick faster presses while the sink is slow still reach the third step", async () => {
  await sink.client.request("read_latest");
  await waitFor(async () => (await status()).playback.status !== "idle");
  await h.runAsync(["rate", "1"]);
  sink.setDelay?.(200);
  await Promise.all(
    [0, 25, 50].map(
      (ms) =>
        new Promise<void>((res) =>
          setTimeout(() => {
            void sink.client.request("rate.step", { direction: 1 }).then(() => res());
          }, ms),
        ),
    ),
  );
  sink.setDelay?.(0);
  assert.equal((await status()).playback.rate, 1.4);
  await h.runAsync(["stop"]);
  await h.runAsync(["rate", "1"]);
});

test("a config reload tells the helper to re-register its chords", async () => {
  let changed = false;
  sink.client.onNotification((n) => {
    if (n.method === "config.changed") changed = true;
  });
  await sink.client.request("helper.report", { version: "test", accessibility: true, hotkeys: [] });
  h.daemon.kill("SIGHUP");
  await waitFor(async () => changed);
});
