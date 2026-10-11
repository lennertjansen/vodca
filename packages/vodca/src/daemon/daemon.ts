import { ErrorCode, type ItemSummary } from "vodca-client";
import { ensureDir } from "../platform/fs.ts";
import type { Logger } from "../platform/log.ts";
import type { Paths } from "../platform/paths.ts";
import { VERSION } from "../version.ts";
import { Inbox } from "./inbox.ts";
import { RpcFault, RpcServer } from "./server.ts";
import { Spool } from "./spool.ts";
import { StateStore } from "./state.ts";

export interface DaemonOptions {
  paths: Paths;
  log: Logger;
  build?: string;
}

/** Wires inbox, spool and the RPC server. Playback arrives in a later slice. */
export class Daemon {
  readonly state = new StateStore();
  readonly inbox: Inbox;
  readonly spool: Spool;
  readonly server: RpcServer;
  private readonly log: Logger;
  private stopping: Promise<void> | null = null;
  private resolveStopped: (() => void) | null = null;
  readonly stopped: Promise<void>;

  constructor(opts: DaemonOptions) {
    this.log = opts.log;
    for (const dir of [
      opts.paths.spool,
      opts.paths.quarantine,
      opts.paths.inbox,
      opts.paths.cache,
      opts.paths.logs,
    ])
      ensureDir(dir);
    this.inbox = new Inbox({ dir: opts.paths.inbox, log: opts.log });
    this.spool = new Spool({
      dir: opts.paths.spool,
      quarantineDir: opts.paths.quarantine,
      inbox: this.inbox,
      log: opts.log,
      onItem: (id) => this.state.update((s) => ({ ...s, latest_item_id: id })),
    });
    this.server = new RpcServer({
      socketPath: opts.paths.socket,
      version: VERSION,
      build: opts.build ?? "dev",
      log: opts.log,
      getState: () => this.state.get(),
    });
    this.stopped = new Promise((r) => {
      this.resolveStopped = r;
    });
    const latest = this.inbox.latest();
    if (latest) this.state.update((s) => ({ ...s, latest_item_id: latest.id }));
    this.state.on("change", (s) => this.server.broadcast("state", s));
    this.registerMethods();
  }

  private registerMethods(): void {
    const s = this.server;
    s.on("status", () => this.state.get());
    s.on("subscribe", (_p, conn) => {
      conn.subscribed = true;
      return { ok: true };
    });
    s.on("spool.poll", () => ({ ingested: this.spool.drain() }));
    s.on("inbox.list", (p) => {
      const limit =
        typeof p === "object" && p && "limit" in p && typeof p.limit === "number" ? p.limit : 20;
      return this.inbox.list(limit) satisfies ItemSummary[];
    });
    s.on("inbox.get", (p) => {
      const id = typeof p === "object" && p && "id" in p && typeof p.id === "string" ? p.id : null;
      const item = id ? this.inbox.get(id) : undefined;
      if (!item) throw new RpcFault(ErrorCode.noItem, `no item ${id}`);
      return item;
    });
    s.on("shutdown", () => {
      setTimeout(() => void this.stop(), 10);
      return { ok: true };
    });
  }

  async start(): Promise<void> {
    await this.server.listen();
    this.spool.start();
    this.log.info("daemon started", { version: VERSION, items: this.inbox.size() });
  }

  stop(): Promise<void> {
    if (this.stopping) return this.stopping;
    this.stopping = (async () => {
      this.log.info("daemon stopping");
      this.spool.stop();
      await this.server.close();
      this.resolveStopped?.();
    })();
    return this.stopping;
  }
}
