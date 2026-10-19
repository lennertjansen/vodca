import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { writeAtomic } from "../platform/fs.ts";

/**
 * Spec 02: one integration per agent. Each knows its config file and how to add, find and remove
 * the vodca hook in it. Install and uninstall go through `install`/`uninstall` below, which keep
 * the original bytes so uninstall restores the file exactly.
 */
export interface Integration {
  agent: AgentId;
  name: string;
  path(): string;
  /** Content with the vodca hook pointing at `command`. `before` is null when the file is absent. */
  add(before: string | null, command: string[]): string;
  /** Content without the vodca hook, or null when it has none. "" means the file should go. */
  remove(current: string): string | null;
  /** The vodca hook command in the file, or null. */
  find(current: string): string | null;
  /** Printed after a fresh install. */
  next?: string;
}

export const AGENTS = ["claude-code", "codex", "cursor", "opencode"] as const;
export type AgentId = (typeof AGENTS)[number];

export function isAgent(s: string | undefined): s is AgentId {
  return (AGENTS as readonly string[]).includes(s ?? "");
}

/** The exact shell command a hook runs: each argument quoted on its own. */
export function hookCommand(program: string[], agent: AgentId): string {
  return [...program, "hook", agent].map(quote).join(" ");
}

/** Matches the compiled binary and the dev form (`node .../main.ts`), quoted or not. */
function isVodcaCommand(command: unknown, agent: AgentId): command is string {
  return (
    typeof command === "string" &&
    new RegExp(`(^|/)(vodca|main\\.ts)"?\\s+hook\\s+${agent}\\s*$`).test(command)
  );
}

// MARK: JSON configs

type Json = Record<string, unknown>;

function parse(text: string | null, path: string): Json {
  if (text === null || text.trim() === "") return {};
  const v = JSON.parse(text) as unknown;
  if (typeof v !== "object" || v === null || Array.isArray(v))
    throw new Error(`${path} is not a JSON object, not touching it`);
  return v as Json;
}

const dump = (v: Json) => `${JSON.stringify(v, null, 2)}\n`;

function obj(parent: Json, key: string): Json {
  const v = parent[key];
  if (typeof v === "object" && v !== null && !Array.isArray(v)) return v as Json;
  const fresh: Json = {};
  parent[key] = fresh;
  return fresh;
}

function arr(parent: Json, key: string): Json[] {
  const v = parent[key];
  if (Array.isArray(v)) return v as Json[];
  const fresh: Json[] = [];
  parent[key] = fresh;
  return fresh;
}

/**
 * Claude Code and Codex share a shape: `hooks.Stop` is a list of groups, each with `hooks`
 * entries of `{type: "command", command}`. Synchronous on purpose: an async hook is killed when a
 * headless run exits (S3).
 */
function stopGroups(agent: AgentId, file: () => string): Omit<Integration, "name" | "next"> {
  const entries = (cfg: Json): Json[] => {
    const stop = (cfg["hooks"] as Json | undefined)?.["Stop"];
    if (!Array.isArray(stop)) return [];
    return stop.flatMap((g) =>
      Array.isArray((g as Json)?.["hooks"]) ? ((g as Json)["hooks"] as Json[]) : [],
    );
  };
  return {
    agent,
    path: file,
    add(before, command) {
      const cfg = parse(before, file());
      const cmd = hookCommand(command, agent);
      const mine = entries(cfg).find((e) => isVodcaCommand(e["command"], agent));
      if (mine) {
        mine["command"] = cmd;
        delete mine["async"];
      } else arr(obj(cfg, "hooks"), "Stop").push({ hooks: [{ type: "command", command: cmd }] });
      return dump(cfg);
    },
    remove(current) {
      const cfg = parse(current, file());
      const hooks = cfg["hooks"] as Json | undefined;
      const stop = hooks?.["Stop"];
      if (!hooks || !Array.isArray(stop)) return null;
      let removed = 0;
      const groups = (stop as Json[]).filter((g) => {
        const list = g["hooks"];
        if (!Array.isArray(list)) return true;
        const kept = (list as Json[]).filter((e) => !isVodcaCommand(e["command"], agent));
        removed += list.length - kept.length;
        g["hooks"] = kept;
        return kept.length > 0;
      });
      if (removed === 0) return null;
      if (groups.length) hooks["Stop"] = groups;
      else delete hooks["Stop"];
      if (Object.keys(hooks).length === 0) delete cfg["hooks"];
      return dump(cfg);
    },
    find(current) {
      const e = entries(parse(current, file())).find((x) => isVodcaCommand(x["command"], agent));
      return e ? (e["command"] as string) : null;
    },
  };
}

/** Cursor: `{"version": 1, "hooks": {"afterAgentResponse": [{"command": ...}]}}`. */
function cursorHooks(file: () => string): Omit<Integration, "name" | "next"> {
  const EVENT = "afterAgentResponse";
  const list = (cfg: Json): Json[] => {
    const v = (cfg["hooks"] as Json | undefined)?.[EVENT];
    return Array.isArray(v) ? (v as Json[]) : [];
  };
  return {
    agent: "cursor",
    path: file,
    add(before, command) {
      const cfg = parse(before, file());
      if (cfg["version"] === undefined) cfg["version"] = 1;
      const cmd = hookCommand(command, "cursor");
      const mine = list(cfg).find((e) => isVodcaCommand(e["command"], "cursor"));
      if (mine) mine["command"] = cmd;
      else arr(obj(cfg, "hooks"), EVENT).push({ command: cmd });
      return dump(cfg);
    },
    remove(current) {
      const cfg = parse(current, file());
      const before = list(cfg);
      const kept = before.filter((e) => !isVodcaCommand(e["command"], "cursor"));
      if (kept.length === before.length) return null;
      const hooks = cfg["hooks"] as Json;
      if (kept.length) hooks[EVENT] = kept;
      else delete hooks[EVENT];
      return dump(cfg);
    },
    find(current) {
      const e = list(parse(current, file())).find((x) => isVodcaCommand(x["command"], "cursor"));
      return e ? (e["command"] as string) : null;
    },
  };
}

// MARK: OpenCode plugin

const PLUGIN_MARK = "// vodca OpenCode plugin.";

/**
 * OpenCode has no command hooks; a plugin file in the global plugin directory does the job. It
 * never throws into OpenCode: on `session.idle` it reads the session's last assistant message and
 * hands it to `vodca hook opencode` on stdin, fire and forget.
 */
export function openCodePlugin(command: string[]): string {
  return `${PLUGIN_MARK} Installed by \`vodca hooks install opencode\`, removed by \`vodca hooks uninstall opencode\`.
import { spawn } from "node:child_process";

const COMMAND = ${JSON.stringify([...command, "hook", "opencode"])};

export const VodcaPlugin = async ({ client, directory }) => ({
  event: async ({ event }) => {
    try {
      if (event?.type !== "session.idle") return;
      const sessionID = event.properties?.sessionID;
      if (!sessionID) return;
      const res = await client.session.messages({ path: { id: sessionID } });
      const messages = Array.isArray(res) ? res : (res?.data ?? []);
      const last = [...messages].reverse().find((m) => m?.info?.role === "assistant");
      if (!last) return;
      const text = (last.parts ?? [])
        .filter((p) => p?.type === "text" && !p.synthetic && !p.ignored)
        .map((p) => p.text)
        .join("\\n\\n");
      const payload = JSON.stringify({
        hook_event_name: "session.idle",
        session_id: sessionID,
        message_id: last.info.id ?? null,
        model: last.info.modelID ?? null,
        error: last.info.error?.name ?? null,
        cwd: directory ?? null,
        text,
      });
      const child = spawn(COMMAND[0], COMMAND.slice(1), {
        stdio: ["pipe", "ignore", "ignore"],
        detached: true,
      });
      child.on("error", () => {});
      child.stdin.on("error", () => {});
      child.stdin.end(payload);
      child.unref();
    } catch {
      // Never break OpenCode over a missed capture.
    }
  },
});
`;
}

function openCode(file: () => string): Omit<Integration, "name" | "next"> {
  return {
    agent: "opencode",
    path: file,
    add(_before, command) {
      return openCodePlugin(command);
    },
    remove(current) {
      return current.startsWith(PLUGIN_MARK) ? "" : null;
    },
    find(current) {
      if (!current.startsWith(PLUGIN_MARK)) return null;
      const m = /^const COMMAND = (\[.*\]);$/m.exec(current);
      try {
        const argv = JSON.parse(m?.[1] ?? "") as string[];
        return argv.map(quote).join(" ");
      } catch {
        return null;
      }
    },
  };
}

export const INTEGRATIONS: Record<AgentId, Integration> = {
  "claude-code": {
    ...stopGroups("claude-code", () => join(homedir(), ".claude", "settings.json")),
    name: "Claude Code",
  },
  codex: {
    ...stopGroups("codex", () => join(homedir(), ".codex", "hooks.json")),
    name: "Codex",
    next: "Codex runs new hooks only once trusted: open Codex and review it under /hooks.",
  },
  cursor: { ...cursorHooks(() => join(homedir(), ".cursor", "hooks.json")), name: "Cursor" },
  opencode: {
    ...openCode(() => join(homedir(), ".config", "opencode", "plugins", "vodca.js")),
    name: "OpenCode",
    next: "OpenCode loads plugins at startup: restart running OpenCode sessions.",
  },
};

// MARK: install records

/**
 * What uninstall needs to restore a config byte for byte: the bytes and mode before the first
 * install (null when the file did not exist), the directories install created, and a hash of what
 * install wrote, to tell whether anyone edited the file since.
 */
interface InstallRecord {
  v: 1;
  path: string;
  before_b64: string | null;
  before_mode: number | null;
  created_dirs: string[];
  after_sha256: string;
}

export interface Result {
  changed: boolean;
  message: string;
}

const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const recordPath = (dir: string, agent: AgentId) => join(dir, `${agent}.json`);

function readRecord(dir: string, agent: AgentId): InstallRecord | null {
  try {
    return JSON.parse(readFileSync(recordPath(dir, agent), "utf8")) as InstallRecord;
  } catch {
    return null;
  }
}

function readBytes(path: string): Buffer | null {
  return existsSync(path) ? readFileSync(path) : null;
}

/** Writes keeping the file's mode; creates missing parents and returns the ones it created. */
function writeConfig(path: string, data: string, mode: number | null): string[] {
  const created: string[] = [];
  for (let d = dirname(path); !existsSync(d); d = dirname(d)) created.unshift(d);
  for (const d of created) mkdirSync(d);
  writeAtomic(path, data);
  chmodSync(path, mode ?? 0o644);
  return created;
}

export function install(it: Integration, command: string[], installsDir: string): Result {
  const path = it.path();
  const bytes = readBytes(path);
  const text = bytes?.toString("utf8") ?? null;
  const want = hookCommand(command, it.agent);
  const after = it.add(text, command);
  if (text !== null && it.find(text) === want && sameContent(after, text))
    return { changed: false, message: `${it.name} hook already installed` };
  // Keep the first record: a reinstall (new binary path) must still restore the original file.
  const prior = readRecord(installsDir, it.agent);
  const mode = bytes ? statSync(path).mode & 0o777 : null;
  const created = writeConfig(path, after, mode);
  const record: InstallRecord =
    prior && prior.path === path
      ? { ...prior, after_sha256: sha(after) }
      : {
          v: 1,
          path,
          before_b64: bytes ? bytes.toString("base64") : null,
          before_mode: mode,
          created_dirs: created,
          after_sha256: sha(after),
        };
  writeAtomic(recordPath(installsDir, it.agent), JSON.stringify(record, null, 2));
  const verb = text !== null && it.find(text) ? "updated" : "installed";
  return { changed: true, message: `${it.name} hook ${verb} in ${path}` };
}

export function uninstall(it: Integration, installsDir: string): Result {
  const path = it.path();
  const record = readRecord(installsDir, it.agent);
  const bytes = readBytes(path);
  const done = (message: string): Result => {
    if (record) unlinkSync(recordPath(installsDir, it.agent));
    return { changed: true, message };
  };
  if (record && record.path === path && bytes && sha(bytes) === record.after_sha256) {
    if (record.before_b64 === null) {
      unlinkSync(path);
      for (const d of [...record.created_dirs].reverse())
        if (existsSync(d) && readdirSync(d).length === 0) rmdirSync(d);
    } else {
      writeAtomic(path, Buffer.from(record.before_b64, "base64"));
      chmodSync(path, record.before_mode ?? 0o644);
    }
    return done(`${it.name} hook removed, ${path} restored`);
  }
  // Edited since install, or installed before records existed: take out only our entry.
  const without = bytes ? it.remove(bytes.toString("utf8")) : null;
  if (without === null) {
    if (record) unlinkSync(recordPath(installsDir, it.agent));
    return { changed: false, message: `no ${it.name} hook installed` };
  }
  if (without === "") unlinkSync(path);
  else writeConfig(path, without, statSync(path).mode & 0o777);
  return done(`${it.name} hook removed from ${path} (file changed since install, rest kept)`);
}

export function status(
  it: Integration,
  command: string[],
): { installed: boolean; command: string | null; current: boolean } {
  const bytes = readBytes(it.path());
  let found: string | null = null;
  try {
    found = bytes ? it.find(bytes.toString("utf8")) : null;
  } catch {
    found = null;
  }
  return {
    installed: found !== null,
    command: found,
    current: found === hookCommand(command, it.agent),
  };
}

/** Equal as JSON when both parse (formatting aside), else as text. */
function sameContent(a: string, b: string): boolean {
  try {
    return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
  } catch {
    return a === b;
  }
}

function quote(p: string): string {
  return /[\s"'$`\\]/.test(p) ? `"${p.replace(/(["\\$`])/g, "\\$1")}"` : p;
}
