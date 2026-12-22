import { existsSync } from "node:fs";
import { connect, type ItemSummary, RpcFailure, type State } from "vodca-client";
import { Daemon, DaemonAlreadyRunning } from "../daemon/daemon.ts";
import { isLoaded, readPlistRoot, stopAgent } from "../platform/launchd.ts";
import { createLogger, levelFromEnv } from "../platform/log.ts";
import { resolvePaths } from "../platform/paths.ts";
import { VERSION } from "../version.ts";
import { readAll, runHook } from "./hook.ts";
import {
  DAEMON_LABEL,
  daemonCommand,
  doctorChecks,
  helperCommand,
  hooksCommand,
  selfCommand,
} from "./manage.ts";
import { restartAll, setup, uninstallAll } from "./setup.ts";

const readStdin = () =>
  process.stdin.isTTY ? Promise.resolve("") : readAll(process.stdin, 1024 * 1024);

const USAGE = `usage:
  vodca hook <agent>            spool a hook payload from stdin
  vodca say [text]              speak text from the argument or stdin
  vodca say --raw [text]        same, as written: no markdown or speech rules
                                aliases: pour = say, neat = say --raw
  vodca play [id|latest]        play an inbox item
  vodca read                    read the latest agent reply from the start
  vodca pause | resume | toggle | stop
  vodca seek <+s|-s|seg:N>      rewind or forward by seconds, or jump to a segment
  vodca rate <0.75..2.0>        playback speed
  vodca status [--json]         daemon state
  vodca inbox [n]               newest items
  vodca daemon run|stop|status
  vodca daemon install|uninstall|start|restart     launchd agent
  vodca helper install [--bin path]|uninstall|start|restart|stop|status
  vodca hooks install|uninstall|status <agent>   claude-code, codex, cursor, opencode
  vodca hooks status            every agent
  vodca setup [--yes] [--key-stdin] [--helper path]   key, daemon, app, PATH, agent hooks, Accessibility
  vodca restart                 restart the daemon and the app on the installed build
  vodca uninstall [--purge]     remove hooks and launch agents; --purge also data and key
  vodca doctor                  check the daemon, the app, the key and the hooks
  vodca version`;

/** launchd-run daemons (VODCA_MANAGED in the plist) restart themselves after an upgrade. */
function upgradeWatch(): { upgrade?: { path: string; everyMs: number } } {
  const [path, script] = selfCommand();
  if (process.env["VODCA_MANAGED"] !== "1" || !path || script) return {};
  return { upgrade: { path, everyMs: Number(process.env["VODCA_UPGRADE_CHECK_MS"]) || 30_000 } };
}

const out = (s: string) => process.stdout.write(`${s}\n`);
const err = (s: string) => process.stderr.write(`${s}\n`);

export async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  const paths = resolvePaths();
  switch (cmd) {
    case "hook": {
      const agent = rest[0];
      if (!agent) {
        err("vodca hook: missing agent");
        return 0;
      }
      try {
        await runHook(agent, rest.slice(1), paths, process.stdin);
      } catch (e) {
        err(`vodca hook: ${String(e)}`);
      }
      return 0;
    }
    case "daemon": {
      const code = daemonCommand(rest[0], paths, { out, err });
      return code === 2 ? daemon(rest[0]) : code;
    }
    case "helper": {
      const code = helperCommand(rest[0], rest.slice(1), paths, { out, err });
      if (code === 2) err(USAGE);
      return code;
    }
    case "hooks": {
      const code = hooksCommand(rest[0], rest[1], paths, { out, err });
      if (code === 2) err(USAGE);
      return code;
    }
    case "setup": {
      const helperIdx = rest.indexOf("--helper");
      return setup(
        paths,
        {
          yes: rest.includes("--yes"),
          keyFromStdin: rest.includes("--key-stdin"),
          ...(helperIdx >= 0 && rest[helperIdx + 1]
            ? { helper: rest[helperIdx + 1] as string }
            : {}),
        },
        { out, err },
      );
    }
    case "restart":
      return restartAll({ out, err });
    case "uninstall":
      return uninstallAll(paths, { purge: rest.includes("--purge") }, { out, err });
    case "doctor": {
      let reachable = false;
      let sinkConnected = false;
      let helper: State["helper"] = null;
      try {
        const c = await connect(paths.socket, { client: "cli", version: VERSION, timeoutMs: 1000 });
        reachable = true;
        sinkConnected = c.hello.state.sink.connected;
        helper = c.hello.state.helper;
        c.close();
      } catch {}
      const checks = doctorChecks(paths, reachable, sinkConnected, helper);
      for (const c of checks) out(`${c.ok ? "ok  " : "FAIL"}  ${c.name.padEnd(24)} ${c.detail}`);
      return checks.every((c) => c.ok) ? 0 : 1;
    }
    case "status": {
      const c = await client();
      if (!c) return 1;
      const state = await c.request<State>("status");
      c.close();
      if (rest.includes("--json")) out(JSON.stringify(state, null, 2));
      else out(formatState(state));
      return 0;
    }
    case "inbox": {
      const c = await client();
      if (!c) return 1;
      const limit = Number(rest[0] ?? 20) || 20;
      const items = await c.request<ItemSummary[]>("inbox.list", { limit });
      c.close();
      if (items.length === 0) out("inbox empty");
      for (const i of items)
        out(
          `${i.id}  ${i.received_at}  ${i.agent.padEnd(12)} ${String(i.chars).padStart(6)}  ${i.preview}`,
        );
      return 0;
    }
    case "play": {
      const c = await client();
      if (!c) return 1;
      const r = await rpc(c, "play", { item: rest[0] ?? "latest" });
      c.close();
      if (!r.ok) return 1;
      out(`playing ${(r.value as { item_id: string }).item_id}`);
      return 0;
    }
    case "read": {
      const c = await client();
      if (!c) return 1;
      const r = await rpc(c, "read_latest");
      c.close();
      if (!r.ok) return 1;
      out(`playing ${(r.value as { item_id: string }).item_id}`);
      return 0;
    }
    case "say":
    case "pour":
    case "neat": {
      const raw = cmd === "neat" || rest[0] === "--raw";
      const words = rest[0] === "--raw" ? rest.slice(1) : rest;
      const text = words.length ? words.join(" ") : await readStdin();
      if (!text.trim()) {
        err("vodca say: no text");
        return 2;
      }
      const c = await client();
      if (!c) return 1;
      const r = await rpc(c, "speak", {
        text,
        source: { kind: "manual" },
        ...(raw ? { raw } : {}),
      });
      c.close();
      if (!r.ok) return 1;
      out(`playing ${(r.value as { item_id: string }).item_id}`);
      return 0;
    }
    case "seek": {
      const arg = rest[0] ?? "";
      const params = /^seg:(\d+)$/.test(arg)
        ? { segment: Number(arg.slice(4)) }
        : /^[+-]?\d+(\.\d+)?$/.test(arg)
          ? { by_seconds: Number(arg) }
          : null;
      if (!params) {
        err("vodca seek: expected +10, -10 or seg:3");
        return 2;
      }
      const c = await client();
      if (!c) return 1;
      const r = await rpc(c, "seek", params);
      c.close();
      if (!r.ok) return 1;
      out(formatState(r.value as State));
      return 0;
    }
    case "rate": {
      const value = Number(rest[0]);
      if (!Number.isFinite(value)) {
        err("vodca rate: expected a number like 1.5");
        return 2;
      }
      const c = await client();
      if (!c) return 1;
      const r = await rpc(c, "rate", { value });
      c.close();
      if (!r.ok) return 1;
      out(formatState(r.value as State));
      return 0;
    }
    case "pause":
    case "resume":
    case "toggle":
    case "stop": {
      const c = await client();
      if (!c) return 1;
      const r = await rpc(c, cmd);
      c.close();
      if (!r.ok) return 1;
      out(formatState(r.value as State));
      return 0;
    }
    case "version":
    case "--version":
    case "-v":
      out(`vodca ${VERSION}`);
      return 0;
    // Asking for help is not a mistake: stdout, exit 0. Unknown commands stay a usage error.
    case "help":
    case "--help":
    case "-h":
      out(USAGE);
      return 0;
    default:
      err(USAGE);
      return 2;
  }

  async function rpc(c: Awaited<ReturnType<typeof connect>>, method: string, params?: unknown) {
    try {
      return { ok: true as const, value: await c.request(method, params) };
    } catch (e) {
      err(e instanceof RpcFailure ? e.message : String(e));
      return { ok: false as const };
    }
  }

  async function client() {
    try {
      return await connect(paths.socket, { client: "cli", version: VERSION });
    } catch {
      // Installed for this data root: launchd has it and it is down. Otherwise setup never ran here.
      const installed = readPlistRoot(DAEMON_LABEL) === (process.env["VODCA_HOME"] ?? "");
      err(
        installed
          ? "daemon not running, start it with: vodca restart"
          : "daemon not running, VoDCA is not set up yet: run vodca setup",
      );
      return null;
    }
  }

  async function daemon(sub: string | undefined): Promise<number> {
    switch (sub) {
      case "run": {
        const log = createLogger((l) => process.stderr.write(l), levelFromEnv());
        let d: Daemon;
        try {
          d = new Daemon({ paths, log, ...upgradeWatch() });
        } catch (e) {
          if (e instanceof DaemonAlreadyRunning) {
            err(e.message);
            return 1;
          }
          throw e;
        }
        // Handlers first: the socket appearing is the readiness signal, a signal right after must not kill us.
        const stop = () => void d.stop();
        process.on("SIGINT", stop);
        process.on("SIGTERM", stop);
        process.on("SIGHUP", () => d.reload());
        await d.start();
        await d.stopped;
        return 0;
      }
      case "stop": {
        // An installed agent is unloaded, otherwise KeepAlive would start it again right away.
        // Only when that agent serves this root: a VODCA_HOME daemon must not unload the default one.
        const thisRoot = process.env["VODCA_HOME"] ?? "";
        if (isLoaded(DAEMON_LABEL) && readPlistRoot(DAEMON_LABEL) === thisRoot) {
          const r = stopAgent(DAEMON_LABEL);
          (r.ok ? out : err)(r.message);
          return r.ok ? 0 : 1;
        }
        const c = await client();
        if (!c) return 1;
        await c.request("shutdown");
        c.close();
        out("daemon stopping");
        return 0;
      }
      case "status": {
        if (!existsSync(paths.socket)) {
          out("daemon not running");
          return 1;
        }
        const c = await client();
        if (!c) return 1;
        out(`daemon ${c.hello.daemon_version} (${c.hello.build}) at ${paths.socket}`);
        c.close();
        return 0;
      }
      default:
        err(USAGE);
        return 2;
    }
  }
}

function formatState(s: State): string {
  const p = s.playback;
  return [
    `playback  ${p.status}${p.item_id ? ` ${p.item_id} seg ${p.segment} frame ${p.frame} rate ${p.rate}` : ""}${p.paused_reason ? ` (${p.paused_reason})` : ""}`,
    `sink      ${s.sink.connected ? `connected (${s.sink.client})` : "none"}`,
    `latest    ${s.latest_item_id ?? "none"}`,
    `queue     ${s.queue.length ? s.queue.join(" ") : "empty"}`,
    `usage     ${s.usage.chars_today} chars today, ${s.usage.chars_month} this month`,
  ].join("\n");
}
