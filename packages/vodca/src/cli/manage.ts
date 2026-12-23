import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { HelperReport } from "vodca-client";
import { elevenLabsKey, keychainKey } from "../platform/keychain.ts";
import {
  agentStatus,
  installAgent,
  readPlistProgram,
  startAgent,
  stopAgent,
  uninstallAgent,
} from "../platform/launchd.ts";
import type { Paths } from "../platform/paths.ts";
import { AGENTS, INTEGRATIONS, install, isAgent, status, uninstall } from "./integrations.ts";

export const DAEMON_LABEL = "dev.vodca.daemon";
export const HELPER_LABEL = "dev.vodca.helper";

/** The vodca binary that is running right now. Compiled: the executable itself. Dev: the entry script via node. */
export function selfCommand(): string[] {
  const exe = process.execPath;
  const script = process.argv[1] ?? "";
  if (/\/vodca$/.test(exe)) return [exe];
  return [exe, resolve(script)];
}

/** App Translocation: macOS runs an app opened from a download out of a random read-only path. */
export function isTranslocated(path: string): boolean {
  return path.includes("/AppTranslocation/");
}

/** VoDCA.app next to the CLI (M7), else the bare helper binary. */
export function defaultHelperPath(): string {
  const [exe] = selfCommand();
  const dir = dirname(exe ?? "");
  const app = join(dir, "VoDCA.app", "Contents", "MacOS", "vodca-helper");
  return existsSync(app) ? app : join(dir, "vodca-helper");
}

export interface Out {
  out(s: string): void;
  err(s: string): void;
}

export function daemonCommand(sub: string | undefined, paths: Paths, io: Out): number {
  switch (sub) {
    case "install": {
      const r = installAgent({
        label: DAEMON_LABEL,
        program: [...selfCommand(), "daemon", "run"],
        logPath: join(paths.logs, "vodcad.log"),
        env: process.env["VODCA_HOME"] ? { VODCA_HOME: process.env["VODCA_HOME"] } : undefined,
      });
      io.out(r.message);
      return r.ok ? 0 : 1;
    }
    case "uninstall": {
      const r = uninstallAgent(DAEMON_LABEL);
      (r.ok ? io.out : io.err)(r.message);
      return r.ok ? 0 : 1;
    }
    case "start": {
      const r = startAgent(DAEMON_LABEL);
      io.out(r.message);
      return r.ok ? 0 : 1;
    }
    case "restart": {
      const r = startAgent(DAEMON_LABEL);
      io.out(r.ok ? "restarted dev.vodca.daemon" : r.message);
      return r.ok ? 0 : 1;
    }
    default:
      return 2;
  }
}

export function helperCommand(
  sub: string | undefined,
  args: string[],
  paths: Paths,
  io: Out,
): number {
  switch (sub) {
    case "install": {
      const binIdx = args.indexOf("--bin");
      const bin = binIdx >= 0 ? resolve(args[binIdx + 1] ?? "") : defaultHelperPath();
      if (!existsSync(bin)) {
        io.err(`helper binary not found: ${bin} (pass --bin <path>)`);
        return 1;
      }
      const r = installAgent({
        label: HELPER_LABEL,
        program: [bin, "run"],
        logPath: join(paths.logs, "vodca-helper.log"),
        env: process.env["VODCA_HOME"] ? { VODCA_HOME: process.env["VODCA_HOME"] } : undefined,
      });
      io.out(r.message);
      return r.ok ? 0 : 1;
    }
    case "uninstall": {
      const r = uninstallAgent(HELPER_LABEL);
      (r.ok ? io.out : io.err)(r.message);
      return r.ok ? 0 : 1;
    }
    case "start":
    case "restart": {
      const r = startAgent(HELPER_LABEL);
      io.out(r.message);
      return r.ok ? 0 : 1;
    }
    case "stop": {
      const r = stopAgent(HELPER_LABEL);
      io.out(r.message);
      return r.ok ? 0 : 1;
    }
    case "status": {
      const s = agentStatus(HELPER_LABEL);
      io.out(
        s.installed
          ? `helper ${s.running ? `running (pid ${s.pid})` : "installed, not running"}`
          : "helper not installed",
      );
      return s.running ? 0 : 1;
    }
    default:
      return 2;
  }
}

export function hooksCommand(
  sub: string | undefined,
  agent: string | undefined,
  paths: Paths,
  io: Out,
): number {
  if (sub === "status" && agent === undefined) {
    for (const a of AGENTS) {
      const st = status(INTEGRATIONS[a], selfCommand());
      io.out(`${a.padEnd(12)} ${st.installed ? `installed: ${st.command}` : "not installed"}`);
    }
    return 0;
  }
  if (!isAgent(agent)) {
    io.err(`supported agents: ${AGENTS.join(", ")}`);
    return 2;
  }
  const it = INTEGRATIONS[agent];
  try {
    switch (sub) {
      case "install": {
        const r = install(it, selfCommand(), paths.installs);
        io.out(r.message);
        if (r.changed && it.next) io.out(it.next);
        return 0;
      }
      case "uninstall":
        io.out(uninstall(it, paths.installs).message);
        return 0;
      case "status": {
        const st = status(it, selfCommand());
        io.out(st.installed ? `installed: ${st.command}` : "not installed");
        return st.installed ? 0 : 1;
      }
      default:
        return 2;
    }
  } catch (e) {
    io.err(`vodca hooks ${sub} ${agent}: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

/** Installed OpenCode's version, or null when it is not on this machine. */
export function openCodeVersion(): { version: string; major: number } | null {
  for (const bin of ["opencode", join(homedir(), ".opencode", "bin", "opencode")]) {
    const r = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 5000 });
    const m = /(\d+)\.(\d+)\.(\d+)/.exec(r.stdout ?? "");
    if (r.status === 0 && m) return { version: m[0], major: Number(m[1]) };
  }
  return null;
}

/** Newest reply per agent in the inbox, read straight from the item files. */
export function lastCaptures(inboxDir: string): Map<string, string> {
  const last = new Map<string, string>();
  if (!existsSync(inboxDir)) return last;
  for (const name of readdirSync(inboxDir)
    .filter((n) => n.endsWith(".json"))
    .sort()
    .reverse()) {
    try {
      const it = JSON.parse(readFileSync(join(inboxDir, name), "utf8")) as {
        kind?: string;
        agent?: string;
        received_at?: string;
      };
      if (it.kind === "reply" && it.agent && it.received_at && !last.has(it.agent))
        last.set(it.agent, it.received_at);
    } catch {
      // Unreadable items are the inbox's concern.
    }
  }
  return last;
}

export interface DoctorCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export function doctorChecks(
  paths: Paths,
  daemonReachable: boolean,
  sinkConnected: boolean,
  helper: HelperReport | null = null,
): DoctorCheck[] {
  const checks: DoctorCheck[] = [];
  const d = agentStatus(DAEMON_LABEL);
  checks.push({
    name: "daemon agent",
    ok: d.installed,
    detail: d.installed
      ? `installed${d.running ? `, running pid ${d.pid}` : ", not running"}`
      : "not installed (vodca daemon install)",
  });
  checks.push({
    name: "daemon socket",
    ok: daemonReachable,
    detail: daemonReachable ? paths.socket : `not reachable at ${paths.socket}`,
  });
  const prog = readPlistProgram(DAEMON_LABEL);
  const self = selfCommand();
  if (prog)
    checks.push({
      name: "daemon binary",
      ok: prog[0] === self[0],
      detail: prog[0] === self[0] ? (prog[0] ?? "") : `agent runs ${prog[0]}, this is ${self[0]}`,
    });
  const h = agentStatus(HELPER_LABEL);
  checks.push({
    name: "helper agent",
    ok: h.installed && h.running,
    detail: h.installed
      ? h.running
        ? `running pid ${h.pid}`
        : "installed, not running"
      : "not installed (vodca helper install)",
  });
  checks.push({
    name: "audio sink",
    ok: sinkConnected,
    detail: sinkConnected ? "helper connected" : "no sink connected",
  });
  if (helper) {
    checks.push({
      name: "accessibility",
      ok: helper.accessibility,
      detail: helper.accessibility
        ? "granted to vodca-helper"
        : "not granted: System Settings > Privacy & Security > Accessibility > vodca-helper",
    });
    for (const h of helper.hotkeys) {
      if (!h.chord) continue;
      checks.push({
        name: `hotkey ${h.action}`,
        ok: h.ok,
        detail: h.ok ? h.chord : `${h.chord}: ${h.error ?? "failed"}`,
      });
    }
  }
  // The daemon runs from launchd and only finds a key in the Keychain (review 12).
  const stored = keychainKey() !== null;
  const shell = !stored && elevenLabsKey() !== null;
  checks.push({
    name: "elevenlabs key",
    ok: stored,
    detail: stored
      ? "in the Keychain (vodca / elevenlabs)"
      : shell
        ? "only in this shell (ELEVENLABS_API_KEY); the daemon cannot see it, run vodca setup to store it"
        : "missing: run vodca setup",
  });
  // Spec 08: one row per installed agent hook, pointing at this binary, with its last capture.
  const captures = lastCaptures(paths.inbox);
  let any = false;
  for (const a of AGENTS) {
    const st = status(INTEGRATIONS[a], self);
    if (!st.installed) continue;
    any = true;
    const last = captures.get(a);
    const hint = a === "codex" && !last ? ", trust it once in Codex under /hooks" : "";
    // The plugin follows OpenCode 2's contract; on 1.x the file installs but never loads.
    const oc = a === "opencode" ? openCodeVersion() : null;
    const unsupported = oc !== null && oc.major < 2;
    checks.push({
      name: `${a} hook`,
      ok: st.current && !unsupported,
      detail: !st.current
        ? `points at ${st.command}, reinstall: vodca hooks install ${a}`
        : unsupported
          ? `OpenCode ${oc?.version} cannot load it, the plugin needs OpenCode 2`
          : `installed, ${last ? `last capture ${last}` : `no capture yet${hint}`}`,
    });
  }
  if (!any)
    checks.push({
      name: "agent hooks",
      ok: false,
      detail: `none installed (vodca hooks install <${AGENTS.join("|")}>)`,
    });
  return checks;
}
