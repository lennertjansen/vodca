import { createHash } from "node:crypto";
import {
  type Anchor,
  ErrorCode,
  HelperReportSchema,
  type Item,
  type ItemSummary,
} from "vodca-client";
import { ensureDir } from "../platform/fs.ts";
import { elevenLabsKey } from "../platform/keychain.ts";
import { acquireLock } from "../platform/lock.ts";
import type { Logger } from "../platform/log.ts";
import type { Paths } from "../platform/paths.ts";
import { RemoteSink } from "../sink/remote-sink.ts";
import { renderedOf } from "../speech/chars.ts";
import { profileFor } from "../speech/render.ts";
import { buildScript, type Script } from "../speech/script.ts";
import { SegmentCache } from "../synth/cache.ts";
import { ElevenLabsProvider } from "../synth/elevenlabs.ts";
import type { TtsProvider } from "../synth/provider.ts";
import { VERSION } from "../version.ts";
import { type Config, loadConfig } from "./config.ts";
import { Inbox } from "./inbox.ts";
import {
  InvalidPositionError,
  NoSinkError,
  PlaybackController,
  RestartingError,
} from "./playback.ts";
import { Policy, ruleFor } from "./policy.ts";
import { type Connection, RpcFault, RpcServer } from "./server.ts";
import { Spool } from "./spool.ts";
import { StateStore } from "./state.ts";
import { Synthesizer } from "./synthesizer.ts";
import { UpgradeWatch } from "./upgrade.ts";
import { addUsage, type LedgerEntry, pruneLedger, usageTotals } from "./usage.ts";

export interface DaemonOptions {
  paths: Paths;
  log: Logger;
  build?: string;
  /** Test seam: replaces the ElevenLabs provider. */
  provider?: TtsProvider;
  env?: NodeJS.ProcessEnv;
  /** Spec 01: hourly. Tests shorten it. */
  maintenanceIntervalMs?: number;
  inboxMaxAgeDays?: number;
  /**
   * The executable to watch for upgrades, when launchd runs this daemon. A daemon started by hand
   * has none and never exits on its own.
   */
  upgrade?: { path: string; everyMs: number };
  /** Test seam: shorter backoff than spec 05's 0.5/1/2/4 s. */
  retryDelaysMs?: number[];
  /** Test seam: clock for daily/monthly usage rollovers. */
  now?: () => Date;
}

export class DaemonAlreadyRunning extends Error {
  readonly pid: number | null;
  constructor(pid: number | null) {
    super(`vodca daemon already running${pid ? ` (pid ${pid})` : ""}`);
    this.name = "DaemonAlreadyRunning";
    this.pid = pid;
  }
}

/** Wires config, inbox, spool, playback and the RPC server. */
export class Daemon {
  readonly state = new StateStore();
  readonly inbox: Inbox;
  readonly spool: Spool;
  readonly server: RpcServer;
  readonly playback: PlaybackController;
  readonly synth: Synthesizer;
  readonly policy: Policy;
  config: Config;
  private readonly log: Logger;
  private readonly paths: Paths;
  private readonly env: NodeJS.ProcessEnv;
  private readonly injectedProvider: TtsProvider | undefined;
  private readonly upgrade: { path: string; everyMs: number } | undefined;
  private provider: TtsProvider | null = null;
  private sink: RemoteSink | null = null;
  /** The helper was told it may exit: no stream opens until a sink registers again (review 15). */
  private sinkRetiring = false;
  private sinkConn: Connection | null = null;
  private helperConn: Connection | null = null;
  private readonly releaseLock: () => void;
  private readonly maintenanceIntervalMs: number;
  private readonly now: () => Date;
  private usageDay: string;
  private maintenance: NodeJS.Timeout | null = null;
  private upgradeWatch: UpgradeWatch | null = null;
  private stopping: Promise<void> | null = null;
  private resolveStopped: (() => void) | null = null;
  readonly stopped: Promise<void>;

  constructor(opts: DaemonOptions) {
    this.log = opts.log;
    this.paths = opts.paths;
    this.env = opts.env ?? process.env;
    this.injectedProvider = opts.provider;
    this.upgrade = opts.upgrade;
    // Ownership first: nothing mutable is loaded unless this process is the only daemon for the root.
    const lock = acquireLock(opts.paths.lock);
    if (!lock.ok) throw new DaemonAlreadyRunning(lock.pid);
    this.releaseLock = lock.release;
    this.maintenanceIntervalMs = opts.maintenanceIntervalMs ?? 3_600_000;
    this.now = opts.now ?? (() => new Date());
    this.usageDay = localDay(this.now());
    for (const dir of [
      opts.paths.spool,
      opts.paths.quarantine,
      opts.paths.inbox,
      opts.paths.cache,
      opts.paths.logs,
    ])
      ensureDir(dir);
    const loaded = loadConfig(opts.paths.config);
    this.config = loaded.config;
    for (const w of loaded.warnings) opts.log.warn(w);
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
      onItem: (id) => {
        this.state.update((s) => ({ ...s, latest_item_id: id }));
        const item = this.inbox.get(id);
        // The spool can drain before the policy exists (constructor order); those are boot catch-up.
        if (item) void this.policy?.captured(item);
      },
      accept: (agent) => ruleFor(this.config, agent).enabled,
    });
    this.server = new RpcServer({
      socketPath: opts.paths.socket,
      version: VERSION,
      build: opts.build ?? "dev",
      log: opts.log,
      getState: () => this.state.get(),
    });
    this.synth = new Synthesizer({
      cache: new SegmentCache(opts.paths.cache),
      log: opts.log,
      usagePath: opts.paths.usage,
      onUsage: (entry) => this.recordUsage(entry),
      provider: () => this.getProvider(),
      voice: () => this.config.tts.voice,
      model: () => this.config.tts.model,
      dailyBudget: () => this.config.limits.daily_char_budget,
      usage: () => this.currentUsage(),
      ...(opts.retryDelaysMs ? { retryDelaysMs: opts.retryDelaysMs } : {}),
    });
    this.playback = new PlaybackController({
      state: this.state,
      log: opts.log,
      synth: this.synth,
      sink: () => (this.sinkRetiring ? null : this.sink),
      getItem: (id) => this.inbox.get(id),
      scriptOf: (item) => this.scriptOf(item),
      redact: () => this.config.speech.redact,
      onPosition: (p) => this.server.broadcast("position", p),
      persistAnchor: (id, a) => this.inbox.setLastPosition(id, a),
      onFinished: () => void this.policy.finished(),
    });
    this.policy = new Policy({
      config: () => this.config,
      log: opts.log,
      idle: () => {
        const st = this.state.get().playback.status;
        return st === "idle" || st === "ended";
      },
      charsToday: () => this.currentUsage().chars_today,
      getItem: (id) => this.inbox.get(id),
      playIfIdle: async (item) => {
        try {
          return await this.playback.playIfIdle(item, this.resumePoint(item));
        } catch (e) {
          opts.log.warn("policy: auto-play failed", { id: item.id, error: String(e) });
          return "failed";
        }
      },
      chime: () => this.helperConn?.link.notify("chime", {}),
      onQueue: (queue) => this.state.update((s) => ({ ...s, queue })),
    });
    this.stopped = new Promise((r) => {
      this.resolveStopped = r;
    });
    const latest = this.inbox.latest();
    if (latest?.last_position) this.playback.restoreAnchor(latest.id, latest.last_position);
    this.state.update((s) => ({
      ...s,
      playback: { ...s.playback, rate: this.config.playback.rate },
      latest_item_id: latest?.id ?? null,
      usage: usageTotals(opts.paths.usage, this.now()),
    }));
    this.state.on("change", (s) => this.server.broadcast("state", s));
    this.registerMethods();
  }

  private getProvider(): TtsProvider {
    if (this.injectedProvider) return this.injectedProvider;
    if (this.provider) return this.provider;
    const apiKey = elevenLabsKey(this.env);
    if (!apiKey)
      throw new RpcFault(
        ErrorCode.providerAuth,
        // Under launchd no shell environment reaches this process: only the Keychain counts.
        this.env["VODCA_MANAGED"] === "1"
          ? "no ElevenLabs API key in the Keychain: run vodca setup"
          : "no ElevenLabs API key: run vodca setup to store one in the Keychain, or set ELEVENLABS_API_KEY for this vodca daemon run",
      );
    const opts = {
      apiKey,
      ...(this.env["VODCA_ELEVENLABS_BASE_URL"]
        ? { baseUrl: this.env["VODCA_ELEVENLABS_BASE_URL"] }
        : {}),
    };
    this.provider = new ElevenLabsProvider(opts);
    return this.provider;
  }

  /** Rendered on demand from the item text (spec 01), so rule and config changes reach old items. */
  private scriptOf(item: Item): Script {
    return buildScript(item.text, {
      maxChars: this.config.limits.max_item_chars,
      codeBlocks: this.config.speech.code_blocks,
      redact: this.config.speech.redact,
      profile: profileFor(this.config.tts.model),
      raw: item.raw === true,
    });
  }

  private registerMethods(): void {
    const s = this.server;
    s.on("status", () => {
      this.currentUsage();
      return this.state.get();
    });
    s.on("subscribe", (_p, conn) => {
      conn.subscribed = true;
      return { ok: true };
    });
    s.on("spool.poll", () => ({ ingested: this.spool.drain() }));
    s.on("inbox.list", (p) => this.inbox.list(num(p, "limit") ?? 20) satisfies ItemSummary[]);
    s.on("inbox.get", (p) => {
      const item = this.mustItem(str(p, "id"));
      return {
        ...item,
        script: this.scriptOf(item),
      };
    });
    s.on("play", async (p) => {
      const ref = str(p, "item") ?? "latest";
      const item = ref === "latest" ? this.inbox.latest() : this.inbox.get(ref);
      if (!item)
        throw new RpcFault(
          ErrorCode.noItem,
          ref === "latest" ? "inbox is empty" : `no item ${ref}`,
        );
      const segment = num(p, "segment");
      const offsetCp = num(p, "offset_cp");
      let from: Anchor | undefined;
      if (segment !== null) {
        // Explicit position: item offset inside that segment, mapped to the segment's text.
        const script = this.scriptOf(item);
        const seg = script.segments[segment];
        if (!seg) throw new RpcFault(ErrorCode.invalidPosition, `no segment ${segment}`);
        const item_cp = Math.max(
          seg.src_start,
          Math.min(offsetCp ?? seg.src_start, seg.src_end - 1),
        );
        const text_cp = offsetCp === null ? 0 : renderedOf(seg.spans, item_cp);
        from = { segment, text_cp, offset_cp: offsetCp === null ? seg.src_start : item_cp };
      } else {
        // Spec 06: no explicit position resumes from the anchor when it belongs to this item.
        from = this.resumePoint(item);
      }
      await this.startPlayback(item, from);
      return { item_id: item.id };
    });
    s.on("speak", async (p) => {
      const text = str(p, "text");
      if (!text || text.trim() === "") throw new RpcFault(ErrorCode.invalidParams, "text required");
      const source = (typeof p === "object" && p && "source" in p ? p.source : null) as {
        kind?: string;
        app_bundle_id?: string;
      } | null;
      const kind = source?.kind === "selection" ? "selection" : "manual";
      const raw = typeof p === "object" && p && "raw" in p && p.raw === true;
      // An explicit request always speaks its own text: never deduped, never another item.
      const item = this.inbox.add(
        {
          kind,
          agent: kind,
          text: text.trim(),
          text_hash: createHash("sha256").update(text.trim()).digest("hex"),
          source: {
            session_id: null,
            prompt_id: null,
            cwd: null,
            host: null,
            app_bundle_id: source?.app_bundle_id ?? null,
          },
          ...(raw ? { raw } : {}),
        },
        new Date(),
        undefined,
        { force: true },
      );
      if (!item) throw new RpcFault(ErrorCode.internal, "could not store item");
      this.state.update((s) => ({ ...s, latest_item_id: item.id }));
      await this.startPlayback(item);
      return { item_id: item.id };
    });
    s.on("pause", async () => {
      await this.playback.pause();
      return this.state.get();
    });
    s.on("resume", async () => {
      await this.playback.resume();
      return this.state.get();
    });
    // Play/pause: never interrupts. With nothing playing or paused, the latest agent reply,
    // resuming where it was left. Decided inside the playback queue so it never races a play.
    s.on("toggle", async () => {
      const r = await this.wrapPlayback(() =>
        this.playback.toggle(() => {
          const reply = this.inbox.latestReply();
          return reply ? { item: reply, from: this.resumePoint(reply) } : null;
        }),
      );
      if (r === "none") throw new RpcFault(ErrorCode.noItem, "no agent reply yet");
      return this.state.get();
    });
    // Read latest reply: always the newest agent reply, from the start, replacing whatever plays.
    s.on("read_latest", async () => {
      const reply = this.inbox.latestReply();
      if (!reply) throw new RpcFault(ErrorCode.noItem, "no agent reply yet");
      await this.startPlayback(reply);
      return { item_id: reply.id };
    });
    s.on("rate.step", async (p) => {
      const direction = num(p, "direction");
      if (direction !== 1 && direction !== -1)
        throw new RpcFault(ErrorCode.invalidParams, "direction must be 1 or -1");
      await this.playback.step(direction, this.config.playback.rate_steps);
      return this.state.get();
    });
    s.on("hotkeys.get", () => ({
      hotkeys: this.config.hotkeys,
      skip_seconds: this.config.playback.skip_seconds,
    }));
    s.on("player.config", () => ({
      show: this.config.player.show,
      rate_steps: this.config.playback.rate_steps,
      skip_seconds: this.config.playback.skip_seconds,
    }));
    s.on("upgrade.helper_may_exit", async () => {
      if (this.state.get().queue.length > 0) return { ok: false };
      const ok = await this.playback.whenIdle(() => {
        this.sinkRetiring = true;
        return true;
      });
      return { ok: ok === true };
    });
    s.on("helper.report", (p, conn) => {
      const r = HelperReportSchema.safeParse(p);
      if (!r.success) throw new RpcFault(ErrorCode.invalidParams, "invalid helper report");
      this.helperConn = conn;
      this.state.update((st) => ({ ...st, helper: r.data }));
      conn.link.once("close", () => {
        if (this.helperConn === conn) {
          this.helperConn = null;
          this.state.update((st) => ({ ...st, helper: null }));
        }
      });
      return { ok: true };
    });
    s.on("stop", async () => {
      // Stop means quiet: nothing queued starts after it.
      this.policy.clear();
      await this.playback.stop();
      return this.state.get();
    });
    s.on("seek", async (p) => {
      const bySeconds = num(p, "by_seconds");
      const segment = num(p, "segment");
      const offsetCp = num(p, "offset_cp");
      try {
        const r = await this.playback.seek({
          ...(bySeconds !== null ? { bySeconds } : {}),
          ...(segment !== null ? { segment } : {}),
          ...(offsetCp !== null ? { offsetCp } : {}),
        });
        return { ...this.state.get(), approximate: r.approximate };
      } catch (e) {
        if (e instanceof InvalidPositionError)
          throw new RpcFault(ErrorCode.invalidPosition, e.message);
        throw e;
      }
    });
    s.on("rate", async (p) => {
      const value = num(p, "value");
      if (value === null || value < 0.75 || value > 2)
        throw new RpcFault(ErrorCode.invalidParams, "rate must be 0.75 to 2.0");
      await this.playback.rate(value);
      return this.state.get();
    });
    s.on("sink.register", (_p, conn) => this.registerSink(conn));
    s.on("sink.position", (p, conn) => {
      this.sinkNotification(conn, "sink.position", p);
    });
    s.on("sink.state", (p, conn) => {
      this.sinkNotification(conn, "sink.state", p);
    });
    s.on("shutdown", () => {
      setTimeout(() => void this.stop(), 10);
      return { ok: true };
    });
  }

  private async wrapPlayback<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof NoSinkError)
        throw new RpcFault(ErrorCode.noSink, "no audio sink connected, is vodca-helper running?");
      if (e instanceof RestartingError)
        throw new RpcFault(
          ErrorCode.restarting,
          "vodca is restarting on a new build, try again in a moment",
        );
      throw e;
    }
  }

  private startPlayback(item: Item, from?: Anchor): Promise<void> {
    return this.wrapPlayback(() => this.playback.play(item, from));
  }

  private registerSink(conn: Connection): { ok: true } {
    if (this.sink) {
      this.log.warn("sink replaced", { previous: this.sink.client, next: conn.client });
      this.sink.emit("gone");
    }
    const sink = new RemoteSink(conn.client ?? "unknown", conn.link);
    sink.once("gone", () => {
      if (this.sink === sink) {
        this.sink = null;
        this.sinkRetiring = false;
        this.sinkConn = null;
        this.state.update((s) => ({ ...s, sink: { connected: false, client: null } }));
        this.log.info("sink disconnected", { client: sink.client });
      }
    });
    this.sink = sink;
    this.sinkRetiring = false;
    this.sinkConn = conn;
    this.state.update((s) => ({ ...s, sink: { connected: true, client: sink.client } }));
    this.log.info("sink registered", { client: sink.client });
    return { ok: true };
  }

  private sinkNotification(conn: Connection, method: string, params: unknown): void {
    if (!this.sink || conn !== this.sinkConn) return;
    this.sink.handle(method, params);
  }

  private mustItem(id: string | null): Item {
    const item = id ? this.inbox.get(id) : undefined;
    if (!item) throw new RpcFault(ErrorCode.noItem, `no item ${id}`);
    return item;
  }

  /**
   * Spec 08: SIGHUP re-reads config. Playback continues; the provider is rebuilt on its next request
   * so a changed key or base URL takes effect without dropping the current stream.
   */
  /** Where an item continues: the live anchor if it is this item's, else its persisted position. */
  private resumePoint(item: Item): Anchor | undefined {
    return this.playback.anchorFor(item.id) ?? this.inbox.get(item.id)?.last_position ?? undefined;
  }

  reload(): void {
    const loaded = loadConfig(this.paths.config);
    for (const w of loaded.warnings) this.log.warn(w);
    this.config = loaded.config;
    this.provider = null;
    // The helper re-registers chords and re-reads skip seconds.
    this.helperConn?.link.notify("config.changed", {});
    this.log.info("config reloaded", { config: this.paths.config });
  }

  private recordUsage(entry: LedgerEntry): void {
    if (localDay(this.now()) !== this.usageDay) {
      this.refreshUsage();
      return;
    }
    if (entry.status === "rejected") return;
    this.state.update((s) => ({ ...s, usage: addUsage(s.usage, entry) }));
  }

  private refreshUsage(): void {
    const now = this.now();
    this.usageDay = localDay(now);
    this.state.update((s) => ({ ...s, usage: usageTotals(this.paths.usage, now) }));
  }

  /** Recomputes usage when the local calendar day rolls over, so a daily cap resets at midnight. */
  private currentUsage() {
    if (localDay(this.now()) !== this.usageDay) this.refreshUsage();
    return this.state.get().usage;
  }

  /** Retention on an idle daemon, and keep latest_item_id pointing at something that exists. */
  maintain(): void {
    this.inbox.prune();
    this.spool.pruneQuarantine();
    try {
      pruneLedger(this.paths.usage, this.now());
    } catch (e) {
      this.log.warn("usage: ledger prune failed", { error: String(e) });
    }
    this.currentUsage();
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
    this.spool.pruneQuarantine();
    if (this.upgrade) {
      this.upgradeWatch = new UpgradeWatch(
        this.upgrade.path,
        // Never preempts: decided inside the playback queue, and no new play starts after a yes.
        async () => this.state.get().queue.length === 0 && (await this.playback.retire()),
        () => {
          this.log.info("binary replaced, restarting on the new build");
          void this.stop();
        },
      );
      this.upgradeWatch.start(this.upgrade.everyMs);
    }
    this.maintenance = setInterval(() => this.maintain(), this.maintenanceIntervalMs);
    this.log.info("daemon started", {
      version: VERSION,
      items: this.inbox.size(),
      config: this.paths.config,
    });
  }

  stop(): Promise<void> {
    if (this.stopping) return this.stopping;
    this.stopping = (async () => {
      this.log.info("daemon stopping");
      const drained = this.synth.shutdown();
      await this.playback.stop().catch(() => {});
      await drained;
      this.spool.stop();
      this.upgradeWatch?.stop();
      if (this.maintenance) clearInterval(this.maintenance);
      await this.server.close();
      this.releaseLock();
      this.resolveStopped?.();
    })();
    return this.stopping;
  }
}

function localDay(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function str(p: unknown, key: string): string | null {
  if (typeof p !== "object" || p === null) return null;
  const v = (p as Record<string, unknown>)[key];
  return typeof v === "string" ? v : null;
}

function num(p: unknown, key: string): number | null {
  if (typeof p !== "object" || p === null) return null;
  const v = (p as Record<string, unknown>)[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
