import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import type { State } from "vodca-client";
import { type Stub, startStub } from "../packages/vodca/src/synth/stub-server.ts";
import { BIN, type Harness, NODE_CLI, startDaemon, waitFor } from "./harness.ts";
import { connectTestSink, type TestSink } from "./test-sink.ts";

// Review 08 regressions. Synthetic credentials only.
const K = "sk-ant-api03-Zq8xW2vN5bT7yK1mR4pL9sD3fG6hJ0cV";
const PEM = [
  "-----BEGIN RSA PRIVATE KEY-----",
  "Proc-Type: 4,ENCRYPTED",
  "DEK-Info: AES-256-CBC,00112233",
  "",
  "U1lOVEhFVElDX1RFU1RfREFUQQ==",
  "-----END RSA PRIVATE KEY-----",
].join("\n");

const open: { h: Harness; stub: Stub; sink: TestSink }[] = [];
after(async () => {
  for (const o of open) {
    o.sink.close();
    await o.h.stop();
    await o.stub.close();
  }
});

async function boot(configToml = "", bin = BIN) {
  const stub = await startStub({ secondsPerChar: 0.001 });
  const h = await startDaemon(
    { ELEVENLABS_API_KEY: "test-key", VODCA_ELEVENLABS_BASE_URL: stub.url },
    configToml,
    bin,
  );
  const sink = await connectTestSink(h.socket);
  const status = async () => JSON.parse((await h.runAsync(["status", "--json"])).stdout) as State;
  await waitFor(async () => (await status()).sink.connected, 10_000);
  const o = { h, stub, sink, status };
  open.push(o);
  return o;
}

/** Speak, wait for the first new request, stop. Returns every text field of the new requests. */
async function speak(o: Awaited<ReturnType<typeof boot>>, args: string[], stdin?: string) {
  const n = o.stub.requests.length;
  const r = await o.h.runAsync(args, stdin);
  assert.equal(r.code, 0, r.stderr);
  await waitFor(async () => o.stub.requests.length > n, 10_000);
  await o.h.runAsync(["stop"]);
  return o.stub.requests.slice(n);
}

/** No field holds the key, not even with separators inserted between its characters. */
function assertNoKey(fields: string[], what: string) {
  for (const f of fields) {
    const squeezed = f.replace(/[^A-Za-z0-9]/g, "");
    assert.ok(!squeezed.includes("Zq8xW2vN5b"), `${what}: key material in ${JSON.stringify(f)}`);
    assert.ok(!squeezed.includes("U1lOVEhFVElD"), `${what}: PEM body in ${JSON.stringify(f)}`);
  }
}

const fields = (rs: Stub["requests"]) =>
  rs.flatMap((r) => [r.text, r.previousText ?? "", r.nextText ?? ""]);

test("1: a dash or underscore before a key does not stop redaction", async () => {
  const o = await boot('[speech]\ncode_blocks = "read"\n');
  assertNoKey(fields(await speak(o, ["say", `Case dash -${K}`])), "dash");
  assertNoKey(fields(await speak(o, ["say", "--raw", `Case raw _${K}_`])), "raw underscore");
  assertNoKey(fields(await speak(o, ["say", `\`\`\`\n-${K}\n\`\`\``])), "code read");
  const filler = Array.from({ length: 12 }, (_, i) => `Filler sentence ${i} says nothing.`);
  const rs = await speak(o, ["say", `# -${K}\n\n${filler.join(" ")}`]);
  assertNoKey(fields(rs), "heading and context");
});

test("2: a key split across inline code nodes is redacted", async () => {
  const o = await boot();
  const split = `${K.slice(0, 15)}\`${K.slice(15, 25)}\`${K.slice(25)}`;
  const rs = await speak(o, ["say", `Key ${split} here.`]);
  assertNoKey(fields(rs), "split");
  assert.equal(rs[0]?.text, "Key redacted key here.");
});

test("3: a raw PEM with a blank line is redacted", async () => {
  const o = await boot();
  const rs = await speak(o, ["neat"], `Before.\n\n${PEM}\n\nAfter.`);
  assertNoKey(fields(rs), "raw pem");
  assert.doesNotMatch(rs[0]?.text ?? "", /BEGIN|END/);
});

test("4: a rendering change resumes at the same item offset, not the old segment number", async () => {
  const o = await boot();
  const intro = Array.from({ length: 16 }, (_, i) => `Intro sentence ${i} sets the scene a bit.`);
  const code = Array.from({ length: 20 }, (_, i) => `Hidden code sentence ${i}.`);
  const final = Array.from({ length: 10 }, (_, i) => `Final explanation sentence ${i} wraps up.`);
  const text = `${intro.join(" ")}\n\n\`\`\`\n${code.join("\n")}\n\`\`\`\n\n${final.join(" ")}`;
  assert.equal((await o.h.runAsync(["say", text])).code, 0);
  await waitFor(async () => o.stub.requests.length >= 1);
  assert.equal((await o.h.runAsync(["seek", "seg:1"])).code, 0);
  await waitFor(async () => o.stub.requests.some((r) => r.text.startsWith("Final explanation")));
  // The saved position follows what was heard: let the sink play a little of the final segment.
  const c = await o.h.client();
  const saved = async () => {
    const id = (await o.status()).playback.item_id;
    const it = (await c.request("inbox.get", { id })) as { last_position?: { segment: number } };
    return it.last_position?.segment === 1;
  };
  await waitFor(async () => {
    for (const id of o.sink.streams.keys()) o.sink.advance(id, 2400);
    if ((await o.status()).playback.segment !== 1) return false;
    assert.equal((await o.h.runAsync(["pause"])).code, 0);
    return saved();
  });
  c.close();

  writeFileSync(join(o.h.home, "config.toml"), '[speech]\ncode_blocks = "read"\n');
  o.h.daemon.kill("SIGHUP");
  await waitFor(async () => /config reloaded/.test(o.h.log()));
  const n = o.stub.requests.length;
  assert.equal((await o.h.runAsync(["play"])).code, 0);
  await waitFor(async () => o.stub.requests.length > n);
  assert.match(o.stub.requests[n]?.text ?? "", /^Final explanation sentence \d/);
  await o.h.runAsync(["stop"]);
});

for (const [runtime, bin] of [
  ["binary", BIN],
  ["Node", NODE_CLI],
] as const) {
  test(`5: a large reply renders under the ${runtime}`, async () => {
    const o = await boot("", bin);
    const rs = await speak(o, ["say"], "An ordinary sentence. ".repeat(7000));
    assert.match(rs[0]?.text ?? "", /^An ordinary sentence\./);
  });
}

test("6, 7, 8, R2: URL case, Flash units, chord alternatives, operators", async () => {
  const o = await boot('[tts]\nmodel = "eleven_flash_v2_5"\n');
  const say = async (s: string) => (await speak(o, ["say", s]))[0]?.text;
  assert.equal(
    await say("Case URL https://EXAMPLE.com/private/path?account=123."),
    "Case URL EXAMPLE.com.",
  );
  assert.equal(
    await say(
      "One request took 1 s and 2 s. Cost $1.00. The wait was 1.0 ms. About 40 k rows and 2 M users.",
    ),
    "One request took one second and two seconds. Cost one dollar. The wait was one point zero millisecond. About forty thousand rows and two million users.",
  );
  assert.equal(
    await say("Press ⌃⌥⌘← / ⌃⌥⌘→ to seek."),
    "Press control option command left or control option command right to seek.",
  );
  assert.equal(
    await say("Stop if attempts > limit. The ratio is `a / b`."),
    "Stop if attempts > limit. The ratio is a / b.",
  );
  assert.equal(
    await say("Open System Settings > Privacy > Accessibility."),
    "Open System Settings, Privacy, Accessibility.",
  );
});
