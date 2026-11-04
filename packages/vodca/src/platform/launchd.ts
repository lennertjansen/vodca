import { spawnSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";

export interface AgentSpec {
  label: string;
  program: string[];
  logPath: string;
  env?: Record<string, string> | undefined;
}

export function plistPath(label: string, home = homedir()): string {
  return join(home, "Library", "LaunchAgents", `${label}.plist`);
}

export function renderPlist(spec: AgentSpec): string {
  const args = spec.program.map((a) => `      <string>${escapeXml(a)}</string>`).join("\n");
  // VODCA_MANAGED: this process runs under launchd, so it may exit to restart on a new build.
  const vars = { VODCA_MANAGED: "1", ...spec.env };
  const env = `    <key>EnvironmentVariables</key>\n    <dict>\n${Object.entries(vars)
    .map(([k, v]) => `      <key>${escapeXml(k)}</key>\n      <string>${escapeXml(v)}</string>`)
    .join("\n")}\n    </dict>\n`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>Label</key>
    <string>${escapeXml(spec.label)}</string>
    <key>ProgramArguments</key>
    <array>
${args}
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>ProcessType</key>
    <string>Interactive</string>
    <key>StandardErrorPath</key>
    <string>${escapeXml(spec.logPath)}</string>
    <key>StandardOutPath</key>
    <string>${escapeXml(spec.logPath)}</string>
${env}  </dict>
</plist>
`;
}

export interface LaunchdResult {
  ok: boolean;
  message: string;
}

const domain = () => `gui/${userInfo().uid}`;

function launchctl(args: string[]): { status: number; out: string } {
  const r = spawnSync("launchctl", args, { encoding: "utf8", timeout: 10_000 });
  return { status: r.status ?? -1, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
}

/** Writes the plist and bootstraps it. Idempotent: an existing agent is booted out first. */
export function installAgent(spec: AgentSpec, home = homedir()): LaunchdResult {
  const path = plistPath(spec.label, home);
  mkdirSync(join(home, "Library", "LaunchAgents"), { recursive: true });
  prepareLog(spec.logPath);
  const rendered = renderPlist(spec);
  if (launchctl(["print", `${domain()}/${spec.label}`]).status === 0) {
    launchctl(["bootout", `${domain()}/${spec.label}`]);
    waitUnloaded(spec.label);
  }
  writeFileSync(path, rendered, { mode: 0o644 });
  let r = launchctl(["bootstrap", domain(), path]);
  if (r.status !== 0) {
    // bootout can still be settling; one retry after a short wait.
    waitUnloaded(spec.label);
    sleepMs(500);
    r = launchctl(["bootstrap", domain(), path]);
  }
  return r.status === 0
    ? { ok: true, message: `installed ${spec.label}` }
    : { ok: false, message: `launchctl bootstrap failed: ${r.out}` };
}

/** launchctl bootout returns before the job is gone. Poll until it is, up to 5 s. */
function waitUnloaded(label: string): void {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && launchctl(["print", `${domain()}/${label}`]).status === 0)
    sleepMs(100);
}

function sleepMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Unloads and removes an agent. Not loaded: just the plist goes. Loaded: bootout, then wait until
 * the job is gone; if it is still there the plist stays and the result is a failure (review 12).
 */
export function uninstallAgent(label: string, home = homedir()): LaunchdResult {
  const path = plistPath(label, home);
  if (isLoaded(label)) {
    const r = launchctl(["bootout", `${domain()}/${label}`]);
    waitUnloaded(label);
    if (isLoaded(label))
      return {
        ok: false,
        message: `could not stop ${label}: ${r.out || `launchctl exit ${r.status}`}`,
      };
    if (existsSync(path)) unlinkSync(path);
    return { ok: true, message: `removed ${label}` };
  }
  if (existsSync(path)) unlinkSync(path);
  return { ok: true, message: `removed ${label} (was not loaded)` };
}

export function isLoaded(label: string): boolean {
  return launchctl(["print", `${domain()}/${label}`]).status === 0;
}

/** Loads an installed but stopped agent, or restarts a loaded one. */
export function startAgent(label: string, home = homedir()): LaunchdResult {
  if (isLoaded(label)) {
    const r = launchctl(["kickstart", "-k", `${domain()}/${label}`]);
    return r.status === 0
      ? { ok: true, message: `restarted ${label}` }
      : { ok: false, message: `launchctl kickstart failed: ${r.out}` };
  }
  const path = plistPath(label, home);
  if (!existsSync(path)) return { ok: false, message: `${label} is not installed` };
  const r = launchctl(["bootstrap", domain(), path]);
  return r.status === 0
    ? { ok: true, message: `started ${label}` }
    : { ok: false, message: `launchctl bootstrap failed: ${r.out}` };
}

/**
 * Unloads the job so KeepAlive cannot bring it back. The plist stays installed: `start` or the next
 * login loads it again. Crash restarts are unaffected while the job is loaded.
 */
export function stopAgent(label: string): LaunchdResult {
  if (!isLoaded(label)) return { ok: true, message: `${label} is not running` };
  const r = launchctl(["bootout", `${domain()}/${label}`]);
  waitUnloaded(label);
  return r.status === 0 || !isLoaded(label)
    ? { ok: true, message: `stopped ${label}` }
    : { ok: false, message: `launchctl bootout failed: ${r.out}` };
}

/** Spec 01: log directory 0700, log file 0600, before launchd creates them with looser modes. */
export function prepareLog(logPath: string): void {
  const dir = dirname(logPath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  if (!existsSync(logPath)) closeSync(openSync(logPath, "a", 0o600));
  chmodSync(logPath, 0o600);
}

export function agentStatus(
  label: string,
  home = homedir(),
): { installed: boolean; running: boolean; pid: number | null } {
  const installed = existsSync(plistPath(label, home));
  const r = launchctl(["print", `${domain()}/${label}`]);
  const pid = /pid = (\d+)/.exec(r.out)?.[1];
  return { installed, running: r.status === 0 && pid !== undefined, pid: pid ? Number(pid) : null };
}

/** The VODCA_HOME an installed agent runs with, "" for the default root, null when not installed. */
export function readPlistRoot(label: string, home = homedir()): string | null {
  const path = plistPath(label, home);
  if (!existsSync(path)) return null;
  const xml = readFileSync(path, "utf8");
  const dict = /<key>EnvironmentVariables<\/key>\s*<dict>([\s\S]*?)<\/dict>/.exec(xml)?.[1] ?? "";
  const m = /<key>VODCA_HOME<\/key>\s*<string>([\s\S]*?)<\/string>/.exec(dict);
  return m ? unescapeXml(m[1] ?? "") : "";
}

export function readPlistProgram(label: string, home = homedir()): string[] | null {
  const path = plistPath(label, home);
  if (!existsSync(path)) return null;
  const xml = readFileSync(path, "utf8");
  const arr = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(xml)?.[1] ?? "";
  return [...arr.matchAll(/<string>([\s\S]*?)<\/string>/g)].map((m) => unescapeXml(m[1] ?? ""));
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function unescapeXml(s: string): string {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
