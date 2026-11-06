import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Client, connect } from "vodca-client";

/** Path of the compiled binary under test. Override with VODCA_BIN. */
export const BIN = resolve(
  process.env["VODCA_BIN"] ?? join(import.meta.dirname, "..", "dist", "vodca"),
);
export const FIXTURES = join(import.meta.dirname, "..", "fixtures");

export interface Harness {
  home: string;
  socket: string;
  daemon: ChildProcess;
  log(): string;
  run(args: string[], stdin?: string): { code: number; stdout: string; stderr: string; ms: number };
  /** Async variant for tests that host a sink in-process: spawnSync would block the sink's replies. */
  runAsync(
    args: string[],
    stdin?: string,
  ): Promise<{ code: number; stdout: string; stderr: string }>;
  client(): Promise<Client>;
  stop(): Promise<void>;
}

/** The CLI from source under Node, the runtime the binary must stay portable to (spec 00). */
export const NODE_CLI = join(import.meta.dirname, "node-cli.sh");

export async function startDaemon(
  extraEnv: Record<string, string> = {},
  configToml = "",
  bin = BIN,
): Promise<Harness> {
  if (!existsSync(bin)) throw new Error(`binary missing: ${bin}, run pnpm build:bin`);
  const home = mkdtempSync(join(tmpdir(), "vodca-e2e-"));
  if (configToml) writeFileSync(join(home, "config.toml"), configToml);
  // VODCA_KEYCHAIN=off: no test reads or writes the real login Keychain.
  const env = {
    ...process.env,
    VODCA_HOME: home,
    VODCA_LOG: "debug",
    VODCA_KEYCHAIN: "off",
    ...extraEnv,
  };
  let log = "";
  const daemon = spawn(bin, ["daemon", "run"], { env, stdio: ["ignore", "pipe", "pipe"] });
  daemon.stderr?.on("data", (c: Buffer) => {
    log += c.toString();
  });
  daemon.stdout?.on("data", (c: Buffer) => {
    log += c.toString();
  });
  const socket = join(home, "vodcad.sock");
  const deadline = Date.now() + 5000;
  while (!existsSync(socket)) {
    if (Date.now() > deadline) throw new Error(`daemon did not come up:\n${log}`);
    await new Promise((r) => setTimeout(r, 25));
  }
  return {
    home,
    socket,
    daemon,
    log: () => log,
    run(args, stdin) {
      const t = performance.now();
      const r = spawnSync(bin, args, { env, input: stdin ?? "", encoding: "utf8" });
      return {
        code: r.status ?? -1,
        stdout: r.stdout,
        stderr: r.stderr,
        ms: performance.now() - t,
      };
    },
    runAsync(args, stdin) {
      return new Promise((resolve) => {
        const p = spawn(bin, args, { env, stdio: ["pipe", "pipe", "pipe"] });
        let stdout = "";
        let stderr = "";
        p.stdout.on("data", (c: Buffer) => {
          stdout += c.toString();
        });
        p.stderr.on("data", (c: Buffer) => {
          stderr += c.toString();
        });
        p.on("close", (code) => resolve({ code: code ?? -1, stdout, stderr }));
        p.stdin.end(stdin ?? "");
      });
    },
    client: () => connect(socket, { client: "test", version: "0" }),
    async stop() {
      const c = await connect(socket, { client: "test", version: "0" }).catch(() => null);
      if (c) {
        await c.request("shutdown").catch(() => {});
        c.close();
      }
      await new Promise<void>((r) => {
        if (daemon.exitCode !== null) return r();
        daemon.once("exit", () => r());
        setTimeout(() => {
          daemon.kill("SIGKILL");
          r();
        }, 3000);
      });
      rmSync(home, { recursive: true, force: true });
    },
  };
}

export function fixture(rel: string): string {
  return readFileSync(join(FIXTURES, rel), "utf8");
}

export async function waitFor<T>(fn: () => Promise<T | undefined | false>, ms = 3000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error("timeout waiting for condition");
    await new Promise((r) => setTimeout(r, 25));
  }
}

/**
 * Timing budgets are set on an Apple Silicon Mac. Slower machines (the Intel CI runner) scale them
 * with VODCA_PERF_SCALE; a real regression is several times slower and still fails.
 */
export const PERF = Number(process.env["VODCA_PERF_SCALE"] ?? 1) || 1;

/** Puts an environment variable back; assigning undefined would set the string "undefined". */
export function restoreEnv(key: string, value: string | undefined): void {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}
