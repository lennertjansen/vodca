import assert from "node:assert/strict";
import type { spawnSync } from "node:child_process";
import { test } from "node:test";
import { elevenLabsKey, keychainEnabled, storeElevenLabsKey } from "./keychain.ts";

test("the key goes to security on stdin, never on the command line", () => {
  const calls: { cmd: string; args: readonly string[]; input: unknown }[] = [];
  const run = ((cmd: string, args: readonly string[], opts: { input?: unknown }) => {
    calls.push({ cmd, args, input: opts.input });
    return { status: 0, stdout: "", stderr: "" };
  }) as unknown as typeof spawnSync;
  const r = storeElevenLabsKey("sk_abc123", run);
  assert.equal(r.ok, true);
  assert.equal(calls[0]?.cmd, "/usr/bin/security");
  assert.deepEqual(calls[0]?.args, ["-i"]);
  assert.match(
    String(calls[0]?.input),
    /add-generic-password -U -s vodca -a elevenlabs .* -w sk_abc123/,
  );
  assert.equal(storeElevenLabsKey("bad key; rm", run).ok, false, "anything shell-like is refused");
  assert.equal(calls.length, 1);
});

test("VODCA_KEYCHAIN=off keeps reads away from the Keychain", () => {
  assert.equal(keychainEnabled({ VODCA_KEYCHAIN: "off" }), false);
  assert.equal(elevenLabsKey({ VODCA_KEYCHAIN: "off" }), null);
  assert.equal(elevenLabsKey({ VODCA_KEYCHAIN: "off", ELEVENLABS_API_KEY: "k" }), "k");
});
