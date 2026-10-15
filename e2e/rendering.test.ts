import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { State } from "vodca-client";
import { type Stub, startStub } from "../packages/vodca/src/synth/stub-server.ts";
import { type Harness, startDaemon, waitFor } from "./harness.ts";
import { connectTestSink, type TestSink } from "./test-sink.ts";

const KEY = "sk-ant-api03-Zq8xW2vN5bT7yK1mR4pL9sD3fG6hJ0cV";

const open: { h: Harness; stub: Stub; sink: TestSink }[] = [];
after(async () => {
  for (const o of open) {
    o.sink.close();
    await o.h.stop();
    await o.stub.close();
  }
});

async function boot(configToml = "") {
  const stub = await startStub({ secondsPerChar: 0.01 });
  const h = await startDaemon(
    { ELEVENLABS_API_KEY: "test-key", VODCA_ELEVENLABS_BASE_URL: stub.url },
    configToml,
  );
  const sink = await connectTestSink(h.socket);
  const status = async () => JSON.parse((await h.runAsync(["status", "--json"])).stdout) as State;
  await waitFor(async () => (await status()).sink.connected);
  const o = { h, stub, sink, status };
  open.push(o);
  return o;
}

function hookPayload(message: string): string {
  return JSON.stringify({
    session_id: "8f0e38c3-0000-4000-8000-00000000000a",
    prompt_id: "a1d0c6e8-0000-4000-8000-00000000000b",
    cwd: "/Users/me/code/x",
    hook_event_name: "Stop",
    stop_hook_active: false,
    last_assistant_message: message,
  });
}

test("a captured reply reaches the provider rendered, with keys redacted in text and context", async () => {
  const { h, stub, status } = await boot();
  const filler = Array.from(
    { length: 10 },
    (_, i) => `Sentence ${i} of the opening paragraph says nothing in particular.`,
  ).join(" ");
  const reply = [
    filler,
    `The key ${KEY} is set, see https://example.com/docs/setup and \`~/code/app/src/main.ts\`.`,
    "Then `parseHttpRequest` runs with ⌃⌥⌘S.",
    // Long enough that the tail stays its own segment instead of joining the first.
    filler,
  ].join("\n\n");
  h.run(["hook", "claude-code"], hookPayload(reply));
  await waitFor(async () => (await status()).latest_item_id !== null);
  assert.equal((await h.runAsync(["play"])).code, 0);
  await waitFor(async () => stub.requests.length >= 1);
  // The next segment is requested once playback reaches it.
  const seek = await h.runAsync(["seek", "seg:1"]);
  assert.equal(seek.code, 0, seek.stderr + seek.stdout);
  await waitFor(async () => stub.requests.length >= 2);

  const sent = stub.requests.flatMap((r) => [r.text, r.previousText ?? "", r.nextText ?? ""]);
  for (const field of sent) assert.ok(!field.includes(KEY), "key never leaves the machine");
  assert.match(stub.requests[0]?.nextText ?? "", /redacted key/, "context slice is redacted");
  const second = stub.requests[1]?.text ?? "";
  assert.match(second, /The key redacted key is set, see example\.com and main\.ts\./);
  assert.match(second, /Then parse Http Request runs with control option command S\./);
  await h.runAsync(["stop"]);
});

test("say --raw and neat speak markdown as written, still redacted", async () => {
  const { h, stub } = await boot();
  const r = await h.runAsync(["say", "--raw", `**bold** \`code\` ${KEY}`]);
  assert.equal(r.code, 0, r.stderr);
  await waitFor(async () => stub.requests.length >= 1);
  assert.equal(stub.requests[0]?.text, "**bold** `code` redacted key");

  const n = await h.runAsync(["neat"], "## heading kept");
  assert.equal(n.code, 0, n.stderr);
  await waitFor(async () => stub.requests.length >= 2);
  assert.equal(stub.requests[1]?.text, "## heading kept");

  const rendered = await h.runAsync(["say", "## heading dropped"]);
  assert.equal(rendered.code, 0, rendered.stderr);
  await waitFor(async () => stub.requests.length >= 3);
  assert.equal(stub.requests[2]?.text, "heading dropped");
  await h.runAsync(["stop"]);
});

test("config picks code block mode, and a Flash model gets numbers spelled out", async () => {
  const { h, stub } = await boot(
    '[tts]\nmodel = "eleven_flash_v2_5"\n\n[speech]\ncode_blocks = "announce"\n',
  );
  const r = await h.runAsync(["say", "It took 300 ms.\n\n```sh\nrm -rf build\n```\n\nDone."]);
  assert.equal(r.code, 0, r.stderr);
  await waitFor(async () => stub.requests.length >= 1);
  assert.equal(stub.requests[0]?.text, "It took three hundred milliseconds. Code omitted. Done.");
  assert.equal(stub.requests[0]?.model, "eleven_flash_v2_5");
  await h.runAsync(["stop"]);
});
