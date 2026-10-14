import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { HelperReport } from "vodca-client";
import { elevenLabsKey } from "../platform/keychain.ts";
import {
  agentStatus,
  installAgent,
  readPlistProgram,
  startAgent,
  stopAgent,
  uninstallAgent,
} from "../platform/launchd.ts";
import type { Paths } from "../platform/paths.ts";
import { claudeCodeHookStatus, installClaudeCodeHook, uninstallClaudeCodeHook } from "./hooks.ts";

export const DAEMON_LABEL = "dev.vodca.daemon";
export const HELPER_LABEL = "dev.vodca.helper";

/** The vodca binary that is running right now. Compiled: the executable itself. Dev: the entry script via node. */
export function selfCommand(): string[] {
  const exe = process.execPath;
  const script = process.argv[1] ?? "";
  if (/\/vodca$/.test(exe)) return [exe];
  return [exe, resolve(script)];
}

export function defaultHelperPath(): string {
  const [exe] = selfCommand();
  return join(dirname(exe ?? ""), "vodca-helper");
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
    case "uninstall":
      io.out(uninstallAgent(DAEMON_LABEL).message);
      return 0;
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
    case "uninstall":
      io.out(uninstallAgent(HELPER_LABEL).message);
      return 0;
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

export function hooksCommand(sub: string | undefined, agent: string | undefined, io: Out): number {
  if (agent !== "claude-code") {
    io.err("supported agents: claude-code");
    return 2;
  }
  switch (sub) {
    case "install": {
      const r = installClaudeCodeHook(selfCommand().join(" "));
      io.out(r.message);
      return 0;
    }
    case "uninstall": {
      io.out(uninstallClaudeCodeHook().message);
      return 0;
    }
    case "status": {
      const s = claudeCodeHookStatus();
      io.out(s.installed ? `installed: ${s.command}` : "not installed");
      return s.installed ? 0 : 1;
    }
    default:
      return 2;
  }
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
  const key = elevenLabsKey();
  checks.push({
    name: "elevenlabs key",
    ok: key !== null,
    detail: key
      ? `present (${key.slice(0, 6)}...)`
      : "missing: ELEVENLABS_API_KEY or Keychain item vodca/elevenlabs",
  });
  const hook = claudeCodeHookStatus();
  const hookOk = hook.installed && hook.command?.startsWith(self.join(" ")) === true;
  checks.push({
    name: "claude code hook",
    ok: hookOk,
    detail: hook.installed
      ? hookOk
        ? (hook.command ?? "")
        : `points at ${hook.command}`
      : "not installed (vodca hooks install claude-code)",
  });
  return checks;
}
