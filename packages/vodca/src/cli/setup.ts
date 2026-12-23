import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { connect } from "vodca-client";
import { deleteElevenLabsKey, keychainKey, storeElevenLabsKey } from "../platform/keychain.ts";
import {
  agentStatus,
  installAgent,
  isLoaded,
  readPlistRoot,
  startAgent,
  uninstallAgent,
} from "../platform/launchd.ts";
import type { Paths } from "../platform/paths.ts";
import { VERSION } from "../version.ts";
import { AGENTS, type AgentId, INTEGRATIONS, install, status, uninstall } from "./integrations.ts";
import {
  DAEMON_LABEL,
  defaultHelperPath,
  doctorChecks,
  HELPER_LABEL,
  isTranslocated,
  type Out,
  openCodeVersion,
  selfCommand,
} from "./manage.ts";
import { putOnPath, removeFromPath } from "./pathlink.ts";

export interface SetupOptions {
  /** Answer yes to every question; required without a terminal. */
  yes: boolean;
  /** Read the ElevenLabs key from stdin instead of prompting. */
  keyFromStdin: boolean;
  helper?: string;
  /** How long to wait for the helper's Accessibility grant, interactive runs only. */
  accessibilityWaitMs?: number;
}

/** Agents that look installed for this user, by their config directories or binaries. */
export function detectAgents(home = homedir(), env = process.env): AgentId[] {
  const onPath = (bin: string) =>
    (env["PATH"] ?? "").split(":").some((d) => d && existsSync(join(d, bin)));
  const found: Record<AgentId, boolean> = {
    "claude-code": existsSync(join(home, ".claude")) || onPath("claude"),
    codex: existsSync(join(home, ".codex")) || onPath("codex"),
    cursor: existsSync(join(home, ".cursor")) || existsSync("/Applications/Cursor.app"),
    opencode:
      existsSync(join(home, ".config", "opencode")) ||
      onPath("opencode") ||
      existsSync(join(home, ".opencode", "bin", "opencode")),
  };
  return AGENTS.filter((a) => found[a]);
}

const KEY_SHAPE = /^[A-Za-z0-9_-]{16,256}$/;

/**
 * Spec 08: `vodca setup`. Idempotent; every step says what it did. Key to the Keychain, daemon and
 * VoDCA.app as launch agents, `vodca` on PATH, hooks for the agents found, Accessibility, then
 * doctor.
 */
export async function setup(paths: Paths, o: SetupOptions, io: Out): Promise<number> {
  const interactive = process.stdin.isTTY === true && !o.yes;
  if (!interactive && !o.yes) {
    io.err("vodca setup: no terminal, pass --yes to accept every step");
    return 2;
  }
  const ask = async (q: string): Promise<boolean> => {
    if (!interactive) return true;
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const a = (await rl.question(`${q} [Y/n] `)).trim().toLowerCase();
    rl.close();
    return a === "" || a === "y" || a === "yes";
  };

  // An app opened straight from a download runs from a random read-only path that is gone after
  // the next restart. A launch agent or a hook pointing there would break; nothing is written.
  const helper = resolve(o.helper ?? defaultHelperPath());
  if ([...selfCommand(), helper].some(isTranslocated)) {
    io.err(
      "vodca setup: macOS is running VoDCA from a temporary location. Move VoDCA.app to the Applications folder, open it from there, and set up again.",
    );
    return 1;
  }

  // Attempted steps that failed; any one fails setup, whatever doctor says (review 12, R1).
  const failed: string[] = [];
  const fail = (what: string, why: string) => {
    failed.push(what);
    io.err(`vodca setup: ${what}: ${why}`);
  };

  // 1. ElevenLabs key. Only the Keychain counts: the launchd daemon never sees this shell's
  // environment, so a key from ELEVENLABS_API_KEY is stored too (review 12).
  if (keychainKey()) io.out("key       ElevenLabs key found in the Keychain");
  else {
    const shellKey = process.env["ELEVENLABS_API_KEY"]?.trim() ?? "";
    const key = o.keyFromStdin
      ? (await readStdin()).trim()
      : shellKey
        ? shellKey
        : interactive
          ? await promptHidden("ElevenLabs API key (input hidden): ")
          : "";
    if (!KEY_SHAPE.test(key)) {
      io.err("vodca setup: no valid ElevenLabs key (prompt, --key-stdin, or ELEVENLABS_API_KEY)");
      return 1;
    }
    const r = storeElevenLabsKey(key);
    if (!r.ok) {
      io.err(`vodca setup: could not store the key in the Keychain: ${r.message}`);
      return 1;
    }
    io.out("key       stored in the login Keychain (vodca / elevenlabs)");
  }

  // 2. Daemon.
  const env = process.env["VODCA_HOME"] ? { VODCA_HOME: process.env["VODCA_HOME"] } : undefined;
  const d = installAgent({
    label: DAEMON_LABEL,
    program: [...selfCommand(), "daemon", "run"],
    logPath: join(paths.logs, "vodcad.log"),
    env,
  });
  io.out(`daemon    ${d.message}`);
  if (!d.ok) return 1;

  // 3. VoDCA.app. launchd has no working directory to resolve a relative path against (review 12).
  if (!isExecutableFile(helper)) {
    io.err(`vodca setup: VoDCA.app not found at ${helper} (pass --helper <path>)`);
    return 1;
  }
  const h = installAgent({
    label: HELPER_LABEL,
    program: [helper, "run"],
    logPath: join(paths.logs, "vodca-helper.log"),
    env,
  });
  io.out(`app       ${h.message}`);
  if (!h.ok) return 1;

  // 4. `vodca` on PATH. Homebrew links it already; an app dragged to Applications has no link yet.
  // Whatever happens here, setup goes on: everything else works by absolute path.
  const self = selfCommand();
  try {
    const lines =
      self.length === 1 && self[0]
        ? putOnPath(self[0], paths.installs)
        : ["skipped: this is not the compiled vodca"];
    lines.forEach((l, i) => {
      io.out(`${i === 0 || l.startsWith("not linked") ? "path     " : "         "} ${l}`);
    });
  } catch (e) {
    io.out(`path      not linked: ${e instanceof Error ? e.message : String(e)}`);
  }

  // 5. Hooks for the agents on this machine.
  const found = detectAgents();
  if (found.length === 0)
    io.out("hooks     no supported agent found; add one later with vodca hooks install <agent>");
  for (const a of found) {
    const it = INTEGRATIONS[a];
    if (status(it, selfCommand()).current) {
      io.out(`hooks     ${it.name}: already installed`);
      continue;
    }
    if (a === "opencode") {
      const v = openCodeVersion();
      if (v && v.major < 2) {
        io.out(`hooks     OpenCode ${v.version}: skipped, the plugin needs OpenCode 2`);
        continue;
      }
    }
    if (!(await ask(`Install the ${it.name} hook?`))) continue;
    try {
      const r = install(it, selfCommand(), paths.installs);
      io.out(`hooks     ${r.message}`);
      if (r.changed && it.next) io.out(`          ${it.next}`);
    } catch (e) {
      fail(`${it.name} hook`, e instanceof Error ? e.message : String(e));
    }
  }

  // 6. Accessibility, granted to VoDCA.app; only selection capture needs it.
  const granted = await waitForAccessibility(
    paths,
    interactive ? (o.accessibilityWaitMs ?? 120_000) : 0,
    () => {
      io.out("access    VoDCA needs Accessibility to read selected text. Opening System Settings:");
      io.out("          Privacy & Security > Accessibility > turn on VoDCA (or vodca-helper).");
      spawnSync("/usr/bin/open", [
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
      ]);
    },
  );
  io.out(
    granted === true
      ? "access    Accessibility granted"
      : granted === false
        ? "access    not granted yet; speak-selection stays off until it is (vodca doctor shows it)"
        : "access    the app has not reported yet; vodca doctor shows it once it runs",
  );

  // 7. Doctor.
  io.out("");
  let reachable = false;
  let sink = false;
  let report = null;
  try {
    const c = await connect(paths.socket, { client: "cli", version: VERSION, timeoutMs: 3000 });
    reachable = true;
    sink = c.hello.state.sink.connected;
    report = c.hello.state.helper;
    c.close();
  } catch {}
  const checks = doctorChecks(paths, reachable, sink, report);
  for (const c of checks) io.out(`${c.ok ? "ok  " : "FAIL"}  ${c.name.padEnd(24)} ${c.detail}`);
  if (failed.length) io.err(`vodca setup: failed: ${failed.join(", ")}`);
  return failed.length === 0 && checks.every((c) => c.ok) ? 0 : 1;
}

function isExecutableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * true granted, false not granted after waiting, null the app never reported. Prompts once, the
 * first time the app reports it is not granted.
 */
async function waitForAccessibility(
  paths: Paths,
  waitMs: number,
  prompt: () => void,
): Promise<boolean | null> {
  const deadline = Date.now() + Math.max(waitMs, 8000);
  let prompted = false;
  let seen: boolean | null = null;
  while (Date.now() < deadline) {
    try {
      const c = await connect(paths.socket, { client: "cli", version: VERSION, timeoutMs: 1000 });
      const report = c.hello.state.helper;
      c.close();
      if (report) {
        seen = report.accessibility;
        if (seen) return true;
        if (waitMs === 0) return false;
        if (!prompted) {
          prompt();
          prompted = true;
        }
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  return seen;
}

/**
 * Restarts the daemon and the app when they are installed for this data root, right away, whatever
 * is playing. They restart by themselves after an upgrade once idle; this is the manual way.
 * Nothing installed: says so.
 */
export function restartAll(io: Out): number {
  const root = process.env["VODCA_HOME"] ?? "";
  let any = false;
  let failed = false;
  for (const [label, name] of [
    [DAEMON_LABEL, "daemon"],
    [HELPER_LABEL, "app"],
  ] as const) {
    if (!agentStatus(label).installed || readPlistRoot(label) !== root) continue;
    any = true;
    const r = startAgent(label);
    if (r.ok) io.out(`${name.padEnd(9)} ${r.message}`);
    else {
      failed = true;
      io.err(`${name.padEnd(9)} ${r.message}`);
    }
  }
  if (!any) io.out("nothing to restart: run vodca setup");
  return failed ? 1 : 0;
}

export interface UninstallOptions {
  /** Also delete the inbox, cache, logs, config and the Keychain key. */
  purge: boolean;
}

/**
 * Undo setup: hooks out (configs restored), the PATH link setup made removed, launch agents of
 * this data root removed; with --purge, data and key too, but only once both services are
 * confirmed stopped and every hook is out (review 12).
 */
export function uninstallAll(paths: Paths, o: UninstallOptions, io: Out): number {
  let hooksFailed = false;
  for (const a of AGENTS) {
    const it = INTEGRATIONS[a];
    try {
      const r = uninstall(it, paths.installs);
      if (r.changed) io.out(`hooks     ${r.message}`);
    } catch (e) {
      hooksFailed = true;
      io.err(`hooks     ${it.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  // The link setup made, and only that one. A link it cannot remove counts like a hook left in.
  try {
    const line = removeFromPath(paths.installs);
    if (line) io.out(`path      ${line}`);
  } catch (e) {
    hooksFailed = true;
    io.err(`path      ${e instanceof Error ? e.message : String(e)}`);
  }
  let servicesFailed = false;
  const root = process.env["VODCA_HOME"] ?? "";
  for (const [label, name] of [
    [HELPER_LABEL, "app"],
    [DAEMON_LABEL, "daemon"],
  ] as const) {
    if (!agentStatus(label).installed && !isLoaded(label)) continue;
    // A launch agent installed for another VODCA_HOME is not this uninstall's to remove.
    const theirs = readPlistRoot(label);
    if (theirs !== null && theirs !== root) {
      io.out(
        `${name.padEnd(9)} skipped ${label}: it belongs to ${theirs || "the default data root"}`,
      );
      continue;
    }
    const r = uninstallAgent(label);
    if (r.ok) io.out(`${name.padEnd(9)} ${r.message}`);
    else {
      servicesFailed = true;
      io.err(`${name.padEnd(9)} ${r.message}`);
    }
  }
  if (o.purge && servicesFailed) {
    io.err("data      kept: a service could not be stopped and might still write to it");
    return 1;
  }
  if (o.purge) {
    for (const dir of [paths.inbox, paths.spool, paths.cache, paths.logs])
      rmSync(dir, { recursive: true, force: true });
    // Records of hooks that could not be removed stay, so a later uninstall can still restore.
    if (hooksFailed) io.out("data      install records kept for the hooks still in place");
    else rmSync(paths.installs, { recursive: true, force: true });
    rmSync(paths.usage, { force: true });
    rmSync(paths.config, { force: true });
    const k = deleteElevenLabsKey();
    io.out(`data      removed${k.ok ? ", Keychain key deleted" : ""}`);
  }
  return hooksFailed || servicesFailed ? 1 : 0;
}

async function readStdin(): Promise<string> {
  let s = "";
  for await (const chunk of process.stdin) s += chunk;
  return s;
}

/** Reads a line from the terminal without echoing it. */
function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    process.stdout.write(question);
    stdin.setRawMode?.(true);
    stdin.resume();
    let value = "";
    const onData = (buf: Buffer) => {
      for (const ch of buf.toString("utf8")) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode?.(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u0003") {
          stdin.setRawMode?.(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          process.exit(130);
        }
        if (ch === "\u007f") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on("data", onData);
  });
}
