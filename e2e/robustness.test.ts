import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { connect as netConnect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { connect, type ItemSummary } from "vodca-client";
import { BIN, fixture, startDaemon, waitFor } from "./harness.ts";

const hookEnv = (home: string) => ({ ...process.env, VODCA_HOME: home });

/**
 * Timing budgets are set on an Apple Silicon Mac. Slower machines (the Intel CI runner) scale them
 * with VODCA_PERF_SCALE; a real regression is several times slower and still fails.
 */
const PERF = Number(process.env["VODCA_PERF_SCALE"] ?? 1) || 1;

test("hook never waits on a stalled daemon", async () => {
  const h = await startDaemon();
  try {
    const pid = h.daemon.pid;
    assert.ok(pid);
    process.kill(pid, "SIGSTOP");
    try {
      const t = performance.now();
      const r = spawnSync(BIN, ["hook", "claude-code"], {
        env: hookEnv(h.home),
        input: fixture("hooks/claude-code/stop-ghostty.json"),
        encoding: "utf8",
        timeout: 5000,
      });
      const ms = performance.now() - t;
      assert.equal(r.status, 0);
      assert.equal(r.stdout, "");
      assert.ok(ms < 150 * PERF, `hook took ${ms.toFixed(0)} ms with a stalled daemon`);
    } finally {
      process.kill(pid, "SIGCONT");
    }
  } finally {
    await h.stop();
  }
});

test("hook median latency stays inside the 50 ms budget", () => {
  const home = mkdtempSync(join(tmpdir(), "vodca-e2e-budget-"));
  try {
    const input = fixture("hooks/claude-code/stop-ghostty.json");
    const times: number[] = [];
    for (let i = 0; i < 11; i++) {
      const t = performance.now();
      const r = spawnSync(BIN, ["hook", "claude-code"], { env: hookEnv(home), input });
      times.push(performance.now() - t);
      assert.equal(r.status, 0);
    }
    times.sort((a, b) => a - b);
    const median = times[5] ?? Number.POSITIVE_INFINITY;
    assert.ok(median < 50 * PERF, `median ${median.toFixed(0)} ms`);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("oversized stdin is capped without copying it repeatedly", () => {
  const home = mkdtempSync(join(tmpdir(), "vodca-e2e-cap-"));
  try {
    const input = "x".repeat(32 * 1024 * 1024);
    // Best of three: repeated copying slows every run, a busy machine only some (review 10).
    const times: number[] = [];
    for (let i = 0; i < 3; i++) {
      const t = performance.now();
      const r = spawnSync(BIN, ["hook", "claude-code"], { env: hookEnv(home), input });
      times.push(performance.now() - t);
      assert.equal(r.status, 0);
    }
    const best = Math.min(...times);
    assert.ok(best < 250 * PERF, `32 MiB took ${times.map((t) => t.toFixed(0)).join(", ")} ms`);
    const files = readdirSync(join(home, "spool")).filter((n) => n.endsWith(".json"));
    assert.equal(files.length, 3);
    const env = JSON.parse(readFileSync(join(home, "spool", files[0] ?? ""), "utf8"));
    assert.equal(env.payload_raw.length, 4 * 1024 * 1024);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a second daemon refuses to start and leaves the first one's socket alone", async () => {
  const h = await startDaemon();
  try {
    const inode = statSync(h.socket).ino;
    const r = spawnSync(BIN, ["daemon", "run"], {
      env: hookEnv(h.home),
      encoding: "utf8",
      timeout: 5000,
    });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /already running/);
    assert.equal(statSync(h.socket).ino, inode);
    const c = await h.client();
    c.close();
  } finally {
    await h.stop();
  }
});

test("a stale socket and lock from a dead daemon do not block startup", async () => {
  const home = mkdtempSync(join(tmpdir(), "vodca-e2e-stale-"));
  try {
    writeFileSync(join(home, "vodcad.lock"), "999999\n");
    writeFileSync(join(home, "vodcad.sock"), "");
    const d = spawn(BIN, ["daemon", "run"], { env: hookEnv(home), stdio: "ignore" });
    const c = await waitFor(async () =>
      connect(join(home, "vodcad.sock"), { client: "test", version: "0" }).catch(() => undefined),
    );
    await c.request("shutdown");
    c.close();
    await new Promise<void>((res) => d.once("exit", () => res()));
    assert.equal(existsSync(join(home, "vodcad.sock")), false);
    assert.equal(existsSync(join(home, "vodcad.lock")), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("unknown agent names, including __proto__, are quarantined and the daemon survives", async () => {
  const h = await startDaemon();
  try {
    for (const agent of ["__proto__", "constructor", "nope"]) {
      spawnSync(BIN, ["hook", agent], {
        env: hookEnv(h.home),
        input: fixture("hooks/claude-code/stop-ghostty.json"),
      });
    }
    const q = join(h.home, "spool", "quarantine");
    const reasons = await waitFor(async () => {
      const files = readdirSync(q).filter((n) => n.endsWith(".reason"));
      return files.length === 3 ? files : undefined;
    });
    for (const f of reasons) assert.match(readFileSync(join(q, f), "utf8"), /unknown agent/);
    assert.equal(h.daemon.exitCode, null);
    const c = await h.client();
    c.close();
  } finally {
    await h.stop();
  }
});

test("an envelope with an invalid timestamp is quarantined at startup instead of crashing", async () => {
  const home = mkdtempSync(join(tmpdir(), "vodca-e2e-baddate-"));
  try {
    spawnSync(BIN, ["hook", "claude-code"], {
      env: hookEnv(home),
      input: fixture("hooks/claude-code/stop-ghostty.json"),
    });
    const spool = join(home, "spool");
    const name = readdirSync(spool).find((n) => n.endsWith(".json")) ?? "";
    const env = JSON.parse(readFileSync(join(spool, name), "utf8"));
    env.received_at = "not-a-date";
    writeFileSync(join(spool, name), JSON.stringify(env));
    const d = spawn(BIN, ["daemon", "run"], { env: hookEnv(home), stdio: "ignore" });
    const c = await waitFor(async () =>
      connect(join(home, "vodcad.sock"), { client: "test", version: "0" }).catch(() => undefined),
    );
    assert.equal(existsSync(join(spool, "quarantine", `${name}.reason`)), true);
    assert.equal(d.exitCode, null);
    await c.request("shutdown");
    c.close();
    await new Promise<void>((res) => d.once("exit", () => res()));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("daemon stop does not wait for idle clients to disconnect", async () => {
  const h = await startDaemon();
  const idle = netConnect(h.socket);
  await new Promise<void>((r) => idle.once("connect", () => r()));
  try {
    const t = performance.now();
    const c = await h.client();
    await c.request("shutdown");
    c.close();
    await new Promise<void>((r) => {
      if (h.daemon.exitCode !== null) return r();
      h.daemon.once("exit", () => r());
    });
    const ms = performance.now() - t;
    assert.ok(ms < 1500, `daemon took ${ms.toFixed(0)} ms to exit with an idle client`);
  } finally {
    idle.destroy();
    await h.stop();
  }
});

test("requests without jsonrpc 2.0 are rejected as invalid", async () => {
  const h = await startDaemon();
  try {
    const s = netConnect(h.socket);
    await new Promise<void>((r) => s.once("connect", () => r()));
    const lines: Record<string, unknown>[] = [];
    let buf = "";
    s.on("data", (d) => {
      buf += d.toString();
      let nl = buf.indexOf("\n");
      while (nl >= 0) {
        lines.push(JSON.parse(buf.slice(0, nl)));
        buf = buf.slice(nl + 1);
        nl = buf.indexOf("\n");
      }
    });
    s.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "hello", params: { client: "raw", version: "0", protocol: 1 } })}\n`,
    );
    s.write(`${JSON.stringify({ id: 2, method: "status" })}\n`);
    await waitFor(async () => lines.find((l) => l["id"] === 2));
    const reply = lines.find((l) => l["id"] === 2) as { error?: { code: number } };
    assert.equal(reply.error?.code, -32600);
    s.destroy();
  } finally {
    await h.stop();
  }
});

test("inbox order is the same before and after a restart for same-millisecond captures", async () => {
  const home = mkdtempSync(join(tmpdir(), "vodca-e2e-order-"));
  const spool = join(home, "spool");
  try {
    const base = JSON.parse(fixture("hooks/claude-code/stop-ghostty.json"));
    const { mkdirSync } = await import("node:fs");
    mkdirSync(spool, { recursive: true });
    const ids = [
      "01M4P00000000000000000000A",
      "01M4P00000000000000000000B",
      "01M4P00000000000000000000C",
      "01M4P00000000000000000000D",
      "01M4P00000000000000000000E",
    ];
    const capturedAt = new Date().toISOString();
    ids.forEach((id, i) => {
      const env = {
        v: 1,
        agent: "claude-code",
        // Same millisecond for all five, and recent: the inbox prunes items past its age limit.
        received_at: capturedAt,
        cwd: "/tmp",
        host: { bundle_id: null, entrypoint: null, term_program: null },
        argv: [],
        payload: { ...base, session_id: `s${i}`, last_assistant_message: `reply ${i}` },
      };
      writeFileSync(join(spool, `${id}.json`), JSON.stringify(env));
    });
    const order = async () => {
      const d = spawn(BIN, ["daemon", "run"], { env: { ...hookEnv(home) }, stdio: "ignore" });
      const exited = new Promise<void>((r) => d.once("exit", () => r()));
      try {
        const c = await waitFor(async () =>
          connect(join(home, "vodcad.sock"), { client: "test", version: "0" }).catch(
            () => undefined,
          ),
        );
        const list = await waitFor(async () => {
          const l = await c.request<ItemSummary[]>("inbox.list", { limit: 10 });
          return l.length === 5 ? l : undefined;
        });
        await c.request("shutdown");
        c.close();
        await exited;
        return list.map((i) => i.id);
      } finally {
        // A failed wait must fail the test, not leave a daemon keeping the run alive.
        if (d.exitCode === null && d.signalCode === null) d.kill("SIGKILL");
      }
    };
    const first = await order();
    const second = await order();
    assert.deepEqual(first, [...ids].reverse());
    assert.deepEqual(second, first);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("SIGHUP reloads config instead of killing the daemon", async () => {
  const h = await startDaemon();
  try {
    writeFileSync(join(h.home, "config.toml"), "[playback]\nrate = 1.25\n");
    // Right after the socket appears: the handler must already be in place.
    h.daemon.kill("SIGHUP");
    await waitFor(async () => /config reloaded/.test(h.log()));
    assert.equal(h.daemon.exitCode, null);
    assert.equal(h.daemon.signalCode, null);
    const c = await h.client();
    c.close();
  } finally {
    await h.stop();
  }
});

test("method params are validated: wrong types get invalid params, not a handler crash", async () => {
  const h = await startDaemon();
  try {
    const c = await h.client();
    for (const [method, params] of [
      ["inbox.get", {}],
      ["inbox.list", { limit: "ten" }],
      ["speak", { text: "" }],
      ["sink.register", { formats: ["mp3"], sample_rates: [24000] }],
    ] as const) {
      await assert.rejects(
        c.request(method, params),
        (e: { code?: number }) => e.code === -32602,
        method,
      );
    }
    c.close();
  } finally {
    await h.stop();
  }
});

test("daemon stop under VODCA_HOME never touches the launchd job of another root", async () => {
  const h = await startDaemon();
  try {
    const bin = mkdtempSync(join(tmpdir(), "vodca-fakelaunchctl-"));
    const calls = join(bin, "calls.log");
    writeFileSync(
      join(bin, "launchctl"),
      `#!/bin/sh\necho "$@" >> "${calls}"\ncase "$1" in print) exit 0;; esac\nexit 0\n`,
      { mode: 0o755 },
    );
    // Pretend a default-root daemon agent is installed: an empty env means the default root.
    const agents = join(h.home, "fakehome", "Library", "LaunchAgents");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(agents, { recursive: true });
    writeFileSync(
      join(agents, "dev.vodca.daemon.plist"),
      "<plist><dict><key>Label</key><string>dev.vodca.daemon</string></dict></plist>",
    );
    const r = spawnSync(BIN, ["daemon", "stop"], {
      env: {
        ...process.env,
        VODCA_HOME: h.home,
        HOME: join(h.home, "fakehome"),
        PATH: `${bin}:${process.env["PATH"]}`,
      },
      encoding: "utf8",
    });
    assert.equal(r.status, 0, r.stderr);
    const log = existsSync(calls) ? readFileSync(calls, "utf8") : "";
    assert.doesNotMatch(log, /bootout/, "the other root's job was not unloaded");
    await new Promise<void>((res) => {
      if (h.daemon.exitCode !== null) return res();
      h.daemon.once("exit", () => res());
    });
    assert.notEqual(h.daemon.exitCode, null, "this root's daemon shut down over its socket");
  } finally {
    await h.stop();
  }
});
