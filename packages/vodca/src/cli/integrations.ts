import { createHash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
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
 * the original bytes so uninstall can restore an untouched file exactly.
 */
export interface Integration {
  agent: AgentId;
  name: string;
  path(): string;
  /**
   * Content with the vodca hook pointing at `command`. `before` is null when the file is absent.
   * Throws `Conflict` rather than replace anything it does not own.
   */
  add(before: string | null, command: string[]): string;
  /** Content without the vodca hook, or null when it has none. "" means the file should go. */
  remove(current: string): string | null;
  /** The vodca hook command in the file, or null. */
  find(current: string): string | null;
  /** Printed after a fresh install. */
  next?: string;
}

/** A config vodca will not write, because doing so would replace something that is not its own. */
export class Conflict extends Error {}

export const AGENTS = ["claude-code", "codex", "cursor", "opencode"] as const;
export type AgentId = (typeof AGENTS)[number];

export function isAgent(s: string | undefined): s is AgentId {
  return (AGENTS as readonly string[]).includes(s ?? "");
}

/** The exact shell command a hook runs: each argument its own shell word (review 09). */
export function hookCommand(program: string[], agent: AgentId): string {
  return [...program, "hook", agent].map(quote).join(" ");
}

/** Matches the compiled binary and the dev form (`node .../main.ts`), quoted or not. */
function isVodcaCommand(command: unknown, agent: AgentId): command is string {
  return (
    typeof command === "string" &&
    new RegExp(`(^|/)(vodca|main\\.ts)['"]?\\s+hook\\s+${agent}\\s*$`).test(command)
  );
}

// MARK: JSON configs

type Json = Record<string, unknown>;

function parse(text: string | null, path: string): Json {
  if (text === null || text.trim() === "") return {};
  const v = JSON.parse(text) as unknown;
  if (typeof v !== "object" || v === null || Array.isArray(v))
    throw new Conflict(`${path} is not a JSON object, not touching it`);
  return v as Json;
}

const dump = (v: Json) => `${JSON.stringify(v, null, 2)}\n`;

const kind = (v: unknown) =>
  Array.isArray(v) ? "an array" : v === null ? "null" : `a ${typeof v}`;

/** The object at `key`, created only when absent. Any other existing value is refused (review 09). */
function obj(parent: Json, key: string, where: string): Json {
  const v = parent[key];
  if (v === undefined) {
    const fresh: Json = {};
    parent[key] = fresh;
    return fresh;
  }
  if (typeof v === "object" && v !== null && !Array.isArray(v)) return v as Json;
  throw new Conflict(`${where}: "${key}" is ${kind(v)}, expected an object; not touching it`);
}

function arr(parent: Json, key: string, where: string): Json[] {
  const v = parent[key];
  if (v === undefined) {
    const fresh: Json[] = [];
    parent[key] = fresh;
    return fresh;
  }
  if (Array.isArray(v)) return v as Json[];
  throw new Conflict(`${where}: "${key}" is ${kind(v)}, expected an array; not touching it`);
}

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Claude Code and Codex share a shape: `hooks.Stop` is a list of groups, each with `hooks`
 * entries of `{type: "command", command}`. Synchronous on purpose: an async hook is killed when a
 * headless run exits (S3).
 */
function stopGroups(agent: AgentId, file: () => string): Omit<Integration, "name" | "next"> {
  const entries = (cfg: Json): Json[] => {
    const hooks = cfg["hooks"];
    const stop = isObj(hooks) ? hooks["Stop"] : undefined;
    if (!Array.isArray(stop)) return [];
    return stop.flatMap((g) =>
      isObj(g) && Array.isArray(g["hooks"]) ? (g["hooks"] as unknown[]).filter(isObj) : [],
    );
  };
  return {
    agent,
    path: file,
    add(before, command) {
      const cfg = parse(before, file());
      const cmd = hookCommand(command, agent);
      const stop = arr(obj(cfg, "hooks", file()), "Stop", `${file()}: hooks`);
      const mine = entries(cfg).find((e) => isVodcaCommand(e["command"], agent));
      if (mine) {
        mine["command"] = cmd;
        delete mine["async"];
      } else stop.push({ hooks: [{ type: "command", command: cmd }] });
      return dump(cfg);
    },
    remove(current) {
      const cfg = parse(current, file());
      const hooks = cfg["hooks"];
      const stop = isObj(hooks) ? hooks["Stop"] : undefined;
      if (!isObj(hooks) || !Array.isArray(stop)) return null;
      let removed = 0;
      const groups = stop.filter((g) => {
        if (!isObj(g) || !Array.isArray(g["hooks"])) return true;
        const list = g["hooks"] as unknown[];
        const kept = list.filter((e) => !(isObj(e) && isVodcaCommand(e["command"], agent)));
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
    const hooks = cfg["hooks"];
    const v = isObj(hooks) ? hooks[EVENT] : undefined;
    return Array.isArray(v) ? v.filter(isObj) : [];
  };
  return {
    agent: "cursor",
    path: file,
    add(before, command) {
      const cfg = parse(before, file());
      if (cfg["version"] === undefined) cfg["version"] = 1;
      const cmd = hookCommand(command, "cursor");
      const events = arr(obj(cfg, "hooks", file()), EVENT, `${file()}: hooks`);
      const mine = list(cfg).find((e) => isVodcaCommand(e["command"], "cursor"));
      if (mine) mine["command"] = cmd;
      else events.push({ command: cmd });
      return dump(cfg);
    },
    remove(current) {
      const cfg = parse(current, file());
      const hooks = cfg["hooks"];
      const all = isObj(hooks) ? hooks[EVENT] : undefined;
      if (!isObj(hooks) || !Array.isArray(all)) return null;
      const kept = all.filter((e) => !(isObj(e) && isVodcaCommand(e["command"], "cursor")));
      if (kept.length === all.length) return null;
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
 * OpenCode 2 plugin (spec 02): a default `{id, setup}` export. It follows the session event stream,
 * keeps the text parts of each session's latest assistant message, and when an execution succeeds
 * hands that text to `vodca hook opencode` on stdin, fire and forget. Failed and interrupted turns
 * send nothing. Nothing in it can throw into OpenCode.
 */
export function openCodePlugin(command: string[]): string {
  return `${PLUGIN_MARK} Installed by \`vodca hooks install opencode\`, removed by \`vodca hooks uninstall opencode\`.
// Edits make vodca leave this file alone.
import { spawn } from "node:child_process";

const COMMAND = ${JSON.stringify([...command, "hook", "opencode"])};

function send(payload) {
  const child = spawn(COMMAND[0], COMMAND.slice(1), { stdio: ["pipe", "ignore", "ignore"], detached: true });
  child.on("error", () => {});
  child.stdin.on("error", () => {});
  child.stdin.end(JSON.stringify(payload));
  child.unref();
}

export default {
  id: "vodca",
  setup(ctx) {
    const abort = new AbortController();
    // sessionID -> { messageID, texts: Map<ordinal, text> } for the latest assistant message.
    const turns = new Map();
    const handle = (event) => {
      const data = event?.data;
      const sessionID = data?.sessionID;
      if (!sessionID) return;
      switch (event.type) {
        case "session.text.ended": {
          let turn = turns.get(sessionID);
          if (!turn || turn.messageID !== data.assistantMessageID) {
            turn = { messageID: data.assistantMessageID ?? null, texts: new Map() };
            turns.set(sessionID, turn);
          }
          if (typeof data.text === "string") turn.texts.set(data.ordinal ?? turn.texts.size, data.text);
          return;
        }
        case "session.execution.succeeded": {
          const turn = turns.get(sessionID);
          turns.delete(sessionID);
          if (!turn || turn.texts.size === 0) return;
          const text = [...turn.texts.entries()]
            .sort((a, b) => a[0] - b[0])
            .map((e) => e[1])
            .join("\\n\\n");
          send({
            hook_event_name: "session.execution.succeeded",
            session_id: sessionID,
            message_id: turn.messageID,
            cwd: ctx?.location?.directory ?? null,
            text,
          });
          return;
        }
        case "session.execution.failed":
        case "session.execution.interrupted":
          turns.delete(sessionID);
      }
    };
    (async () => {
      try {
        for await (const event of ctx.event.subscribe({ signal: abort.signal })) {
          try {
            handle(event);
          } catch {
            // One bad event never stops capture.
          }
        }
      } catch {
        // Never break OpenCode over a missed capture.
      }
    })();
    return () => abort.abort();
  },
};
`;
}

/** The program a generated plugin runs, or null when the file is not byte-identical to one. */
function generatedBy(text: string): string[] | null {
  if (!text.startsWith(PLUGIN_MARK)) return null;
  const m = /^const COMMAND = (\[.*\]);$/m.exec(text);
  try {
    const argv = JSON.parse(m?.[1] ?? "") as unknown;
    if (!Array.isArray(argv) || !argv.every((a) => typeof a === "string")) return null;
    const program = (argv as string[]).slice(0, -2);
    return openCodePlugin(program) === text ? program : null;
  } catch {
    return null;
  }
}

/** The plugin file is vodca's only while it is exactly what vodca wrote (review 09). */
function openCode(file: () => string): Omit<Integration, "name" | "next"> {
  return {
    agent: "opencode",
    path: file,
    add(before, command) {
      if (before !== null && generatedBy(before) === null)
        throw new Conflict(
          before.startsWith(PLUGIN_MARK)
            ? `${file()} changed since install, not touching it; remove it by hand to reinstall`
            : `${file()} exists and is not vodca's, not touching it`,
        );
      return openCodePlugin(command);
    },
    remove(current) {
      if (generatedBy(current)) return "";
      if (current.startsWith(PLUGIN_MARK))
        throw new Conflict(`${file()} changed since install, not touching it; remove it by hand`);
      return null;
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
 * Spec 02, precedence (review 09): user edits are never lost, vodca's hooks always go on uninstall,
 * and the original bytes come back only while the file is exactly what vodca last wrote and the
 * original held no vodca hook. `restore` turns "structural" the moment either stops being true,
 * and stays so across reinstalls.
 */
interface InstallRecord {
  v: 1 | 2;
  path: string;
  before_b64: string | null;
  before_mode: number | null;
  created_dirs: string[];
  after_sha256: string;
  /** Mode vodca left the file with. Absent in v1 records. */
  after_mode?: number;
  /** Absent in v1 records, which were always exact. */
  restore?: "exact" | "structural";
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

function writeRecord(dir: string, agent: AgentId, r: InstallRecord | null): void {
  if (r) writeAtomic(recordPath(dir, agent), JSON.stringify(r, null, 2));
  else if (existsSync(recordPath(dir, agent))) unlinkSync(recordPath(dir, agent));
}

function readBytes(path: string): Buffer | null {
  return existsSync(path) ? readFileSync(path) : null;
}

const modeOf = (path: string) => statSync(path).mode & 0o777;

/** Still exactly what vodca last wrote, content and mode. */
function untouched(r: InstallRecord, bytes: Buffer | null, mode: number | null): boolean {
  return (
    bytes !== null &&
    sha(bytes) === r.after_sha256 &&
    (r.after_mode === undefined || r.after_mode === mode)
  );
}

function missingDirs(path: string): string[] {
  const out: string[] = [];
  for (let d = dirname(path); !existsSync(d); d = dirname(d)) out.unshift(d);
  return out;
}

/** Writes with a given mode, creating missing parents. */
function writeConfig(path: string, data: string | Buffer, mode: number): void {
  for (const d of missingDirs(path)) mkdirSync(d);
  writeAtomic(path, data);
  chmodSync(path, mode);
}

function removeEmpty(dirs: string[]): void {
  for (const d of [...dirs].reverse())
    if (existsSync(d) && readdirSync(d).length === 0) rmdirSync(d);
}

/** One install or uninstall per agent at a time. A lock older than a minute is from a dead process. */
function locked<T>(installsDir: string, agent: AgentId, fn: () => T): T {
  mkdirSync(installsDir, { recursive: true, mode: 0o700 });
  const lock = join(installsDir, `${agent}.lock`);
  let fd: number;
  try {
    fd = openSync(lock, "wx");
  } catch {
    if (Date.now() - statSync(lock).mtimeMs < 60_000)
      throw new Conflict(`another vodca install or uninstall for ${agent} is running`);
    unlinkSync(lock);
    fd = openSync(lock, "wx");
  }
  try {
    return fn();
  } finally {
    closeSync(fd);
    unlinkSync(lock);
  }
}

export function install(it: Integration, command: string[], installsDir: string): Result {
  return locked(installsDir, it.agent, () => {
    const path = it.path();
    const bytes = readBytes(path);
    const mode = bytes ? modeOf(path) : null;
    const text = bytes?.toString("utf8") ?? null;
    const want = hookCommand(command, it.agent);
    const had = text !== null ? it.find(text) : null;
    const after = it.add(text, command);
    if (text !== null && had === want && sameContent(after, text))
      return { changed: false, message: `${it.name} hook already installed` };
    const afterMode = mode ?? 0o644;
    const prior = readRecord(installsDir, it.agent);
    const record: InstallRecord =
      prior && prior.path === path
        ? {
            ...prior,
            v: 2,
            restore:
              (prior.restore ?? "exact") === "exact" && untouched(prior, bytes, mode)
                ? "exact"
                : "structural",
            after_sha256: sha(after),
            after_mode: afterMode,
          }
        : {
            v: 2,
            path,
            before_b64: bytes ? bytes.toString("base64") : null,
            before_mode: mode,
            created_dirs: missingDirs(path),
            after_sha256: sha(after),
            after_mode: afterMode,
            // A file that already held a vodca hook is never the state to go back to.
            restore: had === null ? "exact" : "structural",
          };
    // Record first, config second: a failure in between leaves a record uninstall can resolve.
    writeRecord(installsDir, it.agent, record);
    try {
      const now = readBytes(path);
      if ((now === null) !== (bytes === null) || (now && bytes && !now.equals(bytes)))
        throw new Conflict(`${path} changed during install, try again`);
      writeConfig(path, after, afterMode);
    } catch (e) {
      writeRecord(installsDir, it.agent, prior);
      throw e;
    }
    return {
      changed: true,
      message: `${it.name} hook ${had ? "updated" : "installed"} in ${path}`,
    };
  });
}

export function uninstall(it: Integration, installsDir: string): Result {
  return locked(installsDir, it.agent, () => {
    const path = it.path();
    const record = readRecord(installsDir, it.agent);
    const bytes = readBytes(path);
    const mode = bytes ? modeOf(path) : null;
    const mine = record && record.path === path ? record : null;
    if (mine && (mine.restore ?? "exact") === "exact" && untouched(mine, bytes, mode)) {
      if (mine.before_b64 === null) {
        unlinkSync(path);
        removeEmpty(mine.created_dirs);
        writeRecord(installsDir, it.agent, null);
        return {
          changed: true,
          message: `${it.name} hook removed, deleted ${path}, vodca created it`,
        };
      }
      writeConfig(path, Buffer.from(mine.before_b64, "base64"), mine.before_mode ?? 0o644);
      writeRecord(installsDir, it.agent, null);
      return { changed: true, message: `${it.name} hook removed, ${path} restored` };
    }
    // Edited since install, an older vodca hook, or no record: take out only vodca's entry.
    const without = bytes ? it.remove(bytes.toString("utf8")) : null;
    if (without === null) {
      writeRecord(installsDir, it.agent, null);
      return { changed: false, message: `no ${it.name} hook installed` };
    }
    // The whole file was vodca's (the OpenCode plugin): it is deleted, nothing else is kept.
    if (without === "") {
      unlinkSync(path);
      if (mine) removeEmpty(mine.created_dirs);
      writeRecord(installsDir, it.agent, null);
      return { changed: true, message: `${it.name} hook removed, deleted ${path}` };
    }
    // Record last: if the write fails, a later uninstall can still restore.
    writeConfig(path, without, mode ?? 0o644);
    writeRecord(installsDir, it.agent, null);
    return {
      changed: true,
      message: mine
        ? `${it.name} hook removed from ${path} (file changed since install, rest kept)`
        : `${it.name} hook removed from ${path}`,
    };
  });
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

/** POSIX shell word: plain when only safe characters, else single-quoted (review 09). */
function quote(p: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(p) ? p : `'${p.replace(/'/g, "'\\''")}'`;
}
