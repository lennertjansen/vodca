import assert from "node:assert/strict";
import { test } from "node:test";
import { ElevenLabsProvider } from "./elevenlabs.ts";
import { ProviderError } from "./provider.ts";
import { startStub } from "./stub-server.ts";

const req = (text: string, signal = new AbortController().signal) => ({
  text,
  voice: "v1",
  model: "eleven_v4_turbo",
  format: "pcm_24000" as const,
  previousText: "before",
  signal,
});

test("streams pcm and alignment, reads cost header", async () => {
  const stub = await startStub({ secondsPerChar: 0.01 });
  try {
    const p = new ElevenLabsProvider({ apiKey: "k", baseUrl: stub.url });
    const s = p.synthesize(req("Hello world, this is a test."));
    let bytes = 0;
    const chars: string[] = [];
    for await (const c of s) {
      bytes += c.pcm.length;
      if (c.alignment) chars.push(...c.alignment.chars);
    }
    const meta = await s.meta;
    assert.equal(meta.credits, 28);
    assert.equal(meta.requestId, "stub-1");
    assert.equal(chars.join(""), "Hello world, this is a test.");
    assert.equal(bytes, Math.round(28 * 0.01 * 24000) * 2);
    assert.equal(stub.requests[0]?.previousText, "before");
  } finally {
    await stub.close();
  }
});

test("maps 401, 429, 500 to provider error kinds", async () => {
  const stub = await startStub();
  try {
    const p = new ElevenLabsProvider({ apiKey: "k", baseUrl: stub.url });
    for (const [fault, kind] of [
      ["401", "auth"],
      ["429", "limit"],
      ["500", "error"],
    ] as const) {
      stub.setFault(fault);
      const s = p.synthesize(req("x"));
      await assert.rejects(
        (async () => {
          for await (const _ of s) {
          }
        })(),
        (e: unknown) => e instanceof ProviderError && e.kind === kind,
      );
    }
  } finally {
    await stub.close();
  }
});

test("truncated stream and garbage both raise provider errors, abort stops the stream", async () => {
  const stub = await startStub({ secondsPerChar: 0.05 });
  try {
    const p = new ElevenLabsProvider({ apiKey: "k", baseUrl: stub.url });
    stub.setFault("truncate");
    await assert.rejects(
      (async () => {
        for await (const _ of p.synthesize(
          req("a long enough text to need several chunks of audio"),
        )) {
        }
      })(),
      (e: unknown) => e instanceof ProviderError,
    );
    stub.setFault("garbage");
    await assert.rejects(
      (async () => {
        for await (const _ of p.synthesize(req("x"))) {
        }
      })(),
      /malformed/,
    );
    const ctrl = new AbortController();
    let chunks = 0;
    await assert.rejects(
      (async () => {
        for await (const _ of p.synthesize(
          req("abort after first chunk please, with enough text", ctrl.signal),
        )) {
          chunks++;
          ctrl.abort();
        }
      })(),
      /aborted/,
    );
    assert.equal(chunks, 1);
  } finally {
    await stub.close();
  }
});

test("classify separates quota from rate limits", async () => {
  const { classify } = await import("./elevenlabs.ts");
  assert.equal(classify(401, ""), "auth");
  assert.equal(classify(403, ""), "auth");
  assert.equal(classify(429, '{"detail":{"status":"quota_exceeded"}}'), "quota");
  assert.equal(classify(429, '{"detail":{"status":"too_many_concurrent_requests"}}'), "limit");
  assert.equal(classify(503, ""), "error");
});
