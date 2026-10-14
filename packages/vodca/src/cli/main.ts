#!/usr/bin/env node
import { existsSync } from "node:fs";
import { connect, type ItemSummary, type State } from "vodca-client";
import { Daemon, DaemonAlreadyRunning } from "../daemon/daemon.ts";
import { createLogger, levelFromEnv } from "../platform/log.ts";
import { resolvePaths } from "../platform/paths.ts";
import { VERSION } from "../version.ts";
import { runHook } from "./hook.ts";

const USAGE = `usage:
  vodca hook <agent>            spool a hook payload from stdin
  vodca daemon run|stop|status  foreground daemon, or control a running one
  vodca status [--json]         daemon state
  vodca inbox [n]               newest items
  vodca version`;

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
    case "daemon":
      return daemon(rest[0]);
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
    case "version":
    case "--version":
      out(`vodca ${VERSION}`);
      return 0;
    default:
      err(USAGE);
      return 2;
  }

  async function client() {
    try {
      return await connect(paths.socket, { client: "cli", version: VERSION });
    } catch {
      err("daemon not running, start with: vodca daemon run");
      return null;
    }
  }

  async function daemon(sub: string | undefined): Promise<number> {
    switch (sub) {
      case "run": {
        const log = createLogger((l) => process.stderr.write(l), levelFromEnv());
        let d: Daemon;
        try {
          d = new Daemon({ paths, log });
        } catch (e) {
          if (e instanceof DaemonAlreadyRunning) {
            err(e.message);
            return 1;
          }
          throw e;
        }
        await d.start();
        const stop = () => void d.stop();
        process.on("SIGINT", stop);
        process.on("SIGTERM", stop);
        await d.stopped;
        return 0;
      }
      case "stop": {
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
    `usage     ${s.usage.chars_today} chars today, ${s.usage.chars_month} this month`,
  ].join("\n");
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e) => {
    err(String(e));
    process.exitCode = 1;
  },
);
