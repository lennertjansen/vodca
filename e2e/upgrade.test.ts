import assert from "node:assert/strict";
import { chmodSync, copyFileSync, mkdtempSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { State } from "vodca-client";
import { type Stub, startStub } from "../packages/vodca/src/synth/stub-server.ts";
import { BIN, type Harness, startDaemon, waitFor } from "./harness.ts";
import { connectTestSink, type TestSink } from "./test-sink.ts";

// `brew upgrade` swaps the app and its sandboxed steps cannot reach launchd, so a daemon started by
// launchd notices its executable was replaced and exits once idle; launchd starts the new build.

const cleanups: (() => Promise<void>)[] = [];
after(async () => {
  for (const c of cleanups) await c();
});

/** A daemon running from its own copy of the binary, so the test can replace that copy. */
async function boot(env: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "vodca-upg-"));
  const bin = join(dir, "vodca");
  copyFileSync(BIN, bin);
  chmodSync(bin, 0o755);
  const stub: Stub = await startStub({ secondsPerChar: 0.01 });
  const h: Harness = await startDaemon(
    {
      ELEVENLABS_API_KEY: "test-key",
      VODCA_ELEVENLABS_BASE_URL: stub.url,
      VODCA_UPGRADE_CHECK_MS: "100",
      ...env,
    },
    "",
    bin,
  );
  /** What an upgrade does: a different file at the same path. */
  const replace = () => {
    const next = join(dir, "vodca.new");
    copyFileSync(BIN, next);
    chmodSync(next, 0o755);
    renameSync(next, bin);
  };
  cleanups.push(async () => {
    await h.stop().catch(() => {});
    await stub.close();
  });
  return { h, stub, replace };
}

const exited = (h: Harness) => h.daemon.exitCode !== null || h.daemon.signalCode !== null;

test("a launchd daemon exits cleanly once its binary is replaced and it is idle", async () => {
  const { h, replace } = await boot({ VODCA_MANAGED: "1" });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(exited(h), false, "no upgrade, no exit");
  replace();
  await waitFor(async () => exited(h), 5000);
  assert.equal(h.daemon.exitCode, 0);
  assert.match(h.log(), /binary replaced/);
});

test("it waits while something is playing, and goes when playback stops", async () => {
  const { h, stub, replace } = await boot({ VODCA_MANAGED: "1" });
  const sink: TestSink = await connectTestSink(h.socket);
  cleanups.push(async () => sink.close());
  const status = async () => JSON.parse((await h.runAsync(["status", "--json"])).stdout) as State;
  await waitFor(async () => (await status()).sink.connected);
  assert.equal((await h.runAsync(["say", "Keep playing through the upgrade please."])).code, 0);
  await waitFor(async () => stub.requests.length >= 1);
  replace();
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(exited(h), false, "never interrupts playback");
  assert.ok(!sink.calls.includes("sink.close"));
  assert.equal((await h.runAsync(["stop"])).code, 0);
  await waitFor(async () => exited(h), 5000);
  assert.equal(h.daemon.exitCode, 0);
});

test("a daemon run by hand ignores it", async () => {
  const { h, replace } = await boot({});
  replace();
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(exited(h), false);
});

test("a play still starting when the binary is replaced is not dropped", async () => {
  const { h, stub, replace } = await boot({ VODCA_MANAGED: "1" });
  const sink: TestSink = await connectTestSink(h.socket);
  cleanups.push(async () => sink.close());
  const status = async () => JSON.parse((await h.runAsync(["status", "--json"])).stdout) as State;
  await waitFor(async () => (await status()).sink.connected);
  sink.setDelay?.(800);
  const say = h.runAsync(["say", "This request was accepted and must be spoken."]);
  // sink.open is out and unacknowledged: published status is still idle.
  await waitFor(async () => sink.calls.includes("sink.open"), 5000);
  replace();
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(exited(h), false, "a play in progress keeps the daemon alive");
  sink.setDelay?.(0);
  assert.equal((await say).code, 0);
  await waitFor(async () => stub.requests.length >= 1, 5000);
  assert.ok(!sink.calls.includes("sink.close"), sink.calls.join(","));
  assert.equal((await h.runAsync(["stop"])).code, 0);
  await waitFor(async () => exited(h), 5000);
});

test("the app asks before restarting: yes only when idle, and new plays wait for the new app", async () => {
  const { h, stub } = await boot({});
  const sink: TestSink = await connectTestSink(h.socket);
  cleanups.push(async () => sink.close());
  const status = async () => JSON.parse((await h.runAsync(["status", "--json"])).stdout) as State;
  await waitFor(async () => (await status()).sink.connected);
  const ask = async () => (await sink.client.request("upgrade.helper_may_exit")) as { ok: boolean };

  assert.equal((await h.runAsync(["say", "Playing, so the app must stay."])).code, 0);
  await waitFor(async () => stub.requests.length >= 1);
  assert.equal((await ask()).ok, false, "busy between or during streams");
  assert.equal((await h.runAsync(["stop"])).code, 0);

  assert.equal((await ask()).ok, true);
  // The app is about to go: nothing may open a stream on it now.
  const during = await h.runAsync(["say", "Too early."]);
  assert.equal(during.code, 1);
  assert.match(during.stderr, /no audio sink/);
  // The new build registers: back to normal.
  await sink.client.request("sink.register", { formats: ["pcm_s16le"], sample_rates: [24000] });
  assert.equal((await h.runAsync(["say", "Back."])).code, 0);
  await h.runAsync(["stop"]);
});
