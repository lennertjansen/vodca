import { ErrorCode, type ItemSummary } from "vodca-client";
import { ensureDir } from "../platform/fs.ts";
import { acquireLock } from "../platform/lock.ts";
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
  /** Spec 01: hourly. Tests shorten it. */
  maintenanceIntervalMs?: number;
  inboxMaxAgeDays?: number;
}

export class DaemonAlreadyRunning extends Error {
  readonly pid: number | null;
  constructor(pid: number | null) {
    super(`vodca daemon already running${pid ? ` (pid ${pid})` : ""}`);
    this.name = "DaemonAlreadyRunning";
    this.pid = pid;
  }
}

/** Wires inbox, spool and the RPC server. Playback arrives in a later slice. */
export class Daemon {
  readonly state = new StateStore();
  readonly inbox: Inbox;
  readonly spool: Spool;
  readonly server: RpcServer;
  private readonly log: Logger;
  private readonly releaseLock: () => void;
  private readonly maintenanceIntervalMs: number;
  private maintenance: NodeJS.Timeout | null = null;
  private stopping: Promise<void> | null = null;
  private resolveStopped: (() => void) | null = null;
  readonly stopped: Promise<void>;

  constructor(opts: DaemonOptions) {
    this.log = opts.log;
    // Ownership first: nothing mutable is loaded unless this process is the only daemon for the root.
    const lock = acquireLock(opts.paths.lock);
    if (!lock.ok) throw new DaemonAlreadyRunning(lock.pid);
    this.releaseLock = lock.release;
    this.maintenanceIntervalMs = opts.maintenanceIntervalMs ?? 3_600_000;
    for (const dir of [
      opts.paths.spool,
      opts.paths.quarantine,
      opts.paths.inbox,
      opts.paths.cache,
      opts.paths.logs,
    ])
      ensureDir(dir);
    this.inbox = new Inbox({
      dir: opts.paths.inbox,
      log: opts.log,
      ...(opts.inboxMaxAgeDays !== undefined ? { maxAgeDays: opts.inboxMaxAgeDays } : {}),
    });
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

  /** Retention on an idle daemon, and keep latest_item_id pointing at something that exists. */
  maintain(): void {
    this.inbox.prune();
    const latest = this.inbox.latest()?.id ?? null;
    if (this.state.get().latest_item_id !== latest)
      this.state.update((s) => ({ ...s, latest_item_id: latest }));
  }

  async start(): Promise<void> {
    try {
      await this.server.listen();
    } catch (e) {
      this.releaseLock();
      throw e;
    }
    this.spool.start();
    this.maintenance = setInterval(() => this.maintain(), this.maintenanceIntervalMs);
    this.log.info("daemon started", { version: VERSION, items: this.inbox.size() });
  }

  stop(): Promise<void> {
    if (this.stopping) return this.stopping;
    this.stopping = (async () => {
      this.log.info("daemon stopping");
      this.spool.stop();
      if (this.maintenance) clearInterval(this.maintenance);
      await this.server.close();
      this.releaseLock();
      this.resolveStopped?.();
    })();
    return this.stopping;
  }
}
