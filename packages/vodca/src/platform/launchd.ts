import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";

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
  const env = spec.env
    ? `    <key>EnvironmentVariables</key>\n    <dict>\n${Object.entries(spec.env)
        .map(([k, v]) => `      <key>${escapeXml(k)}</key>\n      <string>${escapeXml(v)}</string>`)
        .join("\n")}\n    </dict>\n`
    : "";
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
  const rendered = renderPlist(spec);
  if (existsSync(path)) launchctl(["bootout", `${domain()}/${spec.label}`]);
  writeFileSync(path, rendered, { mode: 0o644 });
  const r = launchctl(["bootstrap", domain(), path]);
  return r.status === 0
    ? { ok: true, message: `installed ${spec.label}` }
    : { ok: false, message: `launchctl bootstrap failed: ${r.out}` };
}

export function uninstallAgent(label: string, home = homedir()): LaunchdResult {
  const path = plistPath(label, home);
  const r = launchctl(["bootout", `${domain()}/${label}`]);
  if (existsSync(path)) unlinkSync(path);
  return {
    ok: true,
    message: r.status === 0 ? `removed ${label}` : `removed ${label} (was not loaded)`,
  };
}

export function startAgent(label: string): LaunchdResult {
  const r = launchctl(["kickstart", "-k", `${domain()}/${label}`]);
  return r.status === 0
    ? { ok: true, message: `started ${label}` }
    : { ok: false, message: `launchctl kickstart failed: ${r.out || "not installed?"}` };
}

export function stopAgent(label: string): LaunchdResult {
  const r = launchctl(["kill", "SIGTERM", `${domain()}/${label}`]);
  return r.status === 0
    ? { ok: true, message: `stopped ${label}` }
    : { ok: false, message: `launchctl kill failed: ${r.out || "not running?"}` };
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
