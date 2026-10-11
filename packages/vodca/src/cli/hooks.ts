import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { writeAtomic } from "../platform/fs.ts";

export const CLAUDE_SETTINGS = () => join(homedir(), ".claude", "settings.json");

interface HookEntry {
  type: string;
  command: string;
  async?: boolean;
}
interface HookGroup {
  matcher?: string;
  hooks: HookEntry[];
}

export interface HookInstallResult {
  changed: boolean;
  message: string;
}

export function isVodcaHook(entry: HookEntry): boolean {
  return entry.type === "command" && /(^|\/)vodca"?\s+hook claude-code(\s|$)/.test(entry.command);
}

/** Spec 02: merge a Stop hook pointing at this binary into ~/.claude/settings.json. Idempotent, backs up. */
export function installClaudeCodeHook(
  binPath: string,
  settingsPath = CLAUDE_SETTINGS(),
): HookInstallResult {
  const settings = readSettings(settingsPath);
  if (!settings["hooks"]) settings["hooks"] = {};
  const hooks = settings["hooks"] as Record<string, HookGroup[]>;
  if (!hooks["Stop"]) hooks["Stop"] = [];
  const stop = hooks["Stop"];
  const command = `${quote(binPath)} hook claude-code`;
  for (const group of stop) {
    for (const entry of group.hooks ?? []) {
      if (isVodcaHook(entry)) {
        if (entry.command === command)
          return { changed: false, message: "Claude Code hook already installed" };
        entry.command = command;
        entry.async = undefined;
        writeSettings(settingsPath, settings);
        return { changed: true, message: `Claude Code hook updated to ${binPath}` };
      }
    }
  }
  stop.push({ hooks: [{ type: "command", command }] });
  writeSettings(settingsPath, settings);
  return { changed: true, message: `Claude Code hook installed in ${settingsPath}` };
}

export function uninstallClaudeCodeHook(settingsPath = CLAUDE_SETTINGS()): HookInstallResult {
  if (!existsSync(settingsPath)) return { changed: false, message: "no settings file" };
  const settings = readSettings(settingsPath);
  const hooks = settings["hooks"] as Record<string, HookGroup[]> | undefined;
  const stop = hooks?.["Stop"];
  if (!hooks || !stop) return { changed: false, message: "no Claude Code hook installed" };
  let removed = 0;
  for (const group of stop) {
    const before = group.hooks.length;
    group.hooks = group.hooks.filter((e) => !isVodcaHook(e));
    removed += before - group.hooks.length;
  }
  const remaining = stop.filter((g) => g.hooks.length > 0);
  if (remaining.length === 0) delete hooks["Stop"];
  else hooks["Stop"] = remaining;
  if (Object.keys(hooks).length === 0) delete settings["hooks"];
  if (removed === 0) return { changed: false, message: "no Claude Code hook installed" };
  writeSettings(settingsPath, settings);
  return { changed: true, message: "Claude Code hook removed" };
}

export function claudeCodeHookStatus(settingsPath = CLAUDE_SETTINGS()): {
  installed: boolean;
  command: string | null;
} {
  if (!existsSync(settingsPath)) return { installed: false, command: null };
  const settings = readSettings(settingsPath);
  const stop = ((settings["hooks"] as Record<string, HookGroup[]> | undefined)?.["Stop"] ??
    []) as HookGroup[];
  for (const g of stop)
    for (const e of g.hooks ?? [])
      if (isVodcaHook(e)) return { installed: true, command: e.command };
  return { installed: false, command: null };
}

function readSettings(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {};
  const raw = readFileSync(path, "utf8");
  if (!raw.trim()) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function writeSettings(path: string, settings: Record<string, unknown>): void {
  if (existsSync(path)) writeAtomic(`${path}.vodca-backup`, readFileSync(path));
  writeAtomic(path, `${JSON.stringify(settings, null, 2)}\n`);
}

function quote(p: string): string {
  return /[\s"'$`\\]/.test(p) ? `"${p.replace(/(["\\$`])/g, "\\$1")}"` : p;
}
