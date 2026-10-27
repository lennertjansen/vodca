import type { Item } from "vodca-client";
import type { Logger } from "../platform/log.ts";
import type { Config } from "./config.ts";

/** Older captures never auto-play or chime. */
export const STALE_MS = 2 * 60_000;

/** What the playback controller did with an auto-play request (review 10). */
export type StartResult = "started" | "busy" | "empty" | "failed";

export interface PolicyOptions {
  config: () => Config;
  log: Logger;
  /** Nothing playing, starting or paused right now. Only used for the chime. */
  idle: () => boolean;
  /** Characters synthesized today, for the daily budget. */
  charsToday: () => number;
  getItem: (id: string) => Item | undefined;
  /** Starts the item only if playback is free, decided inside the playback command queue. */
  playIfIdle: (item: Item) => Promise<StartResult>;
  chime: () => void;
  onQueue: (ids: string[]) => void;
}

/** What a capture does for one agent: `[capture.sources.<agent>]` over `[capture]`. */
export function ruleFor(config: Config, agent: string) {
  const c = config.capture;
  const r = Object.hasOwn(c.sources, agent) ? c.sources[agent] : undefined;
  return {
    enabled: r?.enabled ?? true,
    autoPlay: r?.auto_play ?? c.auto_play,
    chime: r?.chime ?? c.chime,
  };
}

/**
 * Spec 00, M6: capture policy. Never preempts: whether a reply may start is decided by the playback
 * controller inside its command queue, so a manual play that is still starting always wins; a busy
 * answer queues the reply (FIFO). Only a natural end of an item moves the queue on, and items with
 * nothing to say are skipped. Decisions run one at a time, in capture order. Only agent replies take
 * part; spoken selections and `say` are user actions.
 */
export class Policy {
  private queue: string[] = [];
  private chain: Promise<void> = Promise.resolve();
  private readonly o: PolicyOptions;

  constructor(opts: PolicyOptions) {
    this.o = opts;
  }

  queued(): string[] {
    return [...this.queue];
  }

  /** Resolves once this capture's decision is made. */
  captured(item: Item, now = Date.now()): Promise<void> {
    if (item.kind !== "reply") return Promise.resolve();
    // Replies spooled while the daemon was down are not news: capture them, play nothing.
    if (now - Date.parse(item.received_at) > STALE_MS) return Promise.resolve();
    return this.serial(() => this.decide(item));
  }

  /** The playback controller played an item to its end. */
  finished(): Promise<void> {
    return this.serial(() => this.advance());
  }

  clear(): void {
    if (this.queue.length === 0) return;
    this.queue = [];
    this.o.onQueue([]);
  }

  private serial(fn: () => Promise<void>): Promise<void> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch((e) => this.o.log.warn("policy: decision failed", { error: String(e) }));
    return this.chain;
  }

  private async decide(item: Item): Promise<void> {
    const rule = ruleFor(this.o.config(), item.agent);
    if (!rule.autoPlay) {
      if (rule.chime && this.o.idle()) this.o.chime();
      return;
    }
    if (this.overBudget()) {
      this.o.log.info("policy: daily budget reached, not auto-playing", { id: item.id });
      return;
    }
    if (this.queue.length === 0) {
      const r = await this.o.playIfIdle(item);
      if (r !== "busy") return;
    }
    const max = this.o.config().limits.max_queue;
    if (this.queue.length >= max) {
      this.o.log.info("policy: queue full, captured only", { id: item.id, max });
      return;
    }
    // Capture order is the item id (a ULID). Hooks firing in the same moment can be picked up out of
    // order; the queue still plays them oldest first.
    const at = this.queue.findIndex((q) => q > item.id);
    if (at < 0) this.queue.push(item.id);
    else this.queue.splice(at, 0, item.id);
    this.o.onQueue(this.queued());
  }

  private async advance(): Promise<void> {
    while (this.queue.length) {
      if (this.overBudget()) {
        this.o.log.info("policy: daily budget reached, queue cleared");
        this.clear();
        return;
      }
      const id = this.queue[0] as string;
      const item = this.o.getItem(id);
      if (!item) {
        this.dropHead(); // pruned or deleted while waiting
        continue;
      }
      const r = await this.o.playIfIdle(item);
      // Busy: the user started something; it stays first in line for the next natural end.
      if (r === "busy") return;
      this.dropHead();
      if (r === "started") return;
      // Empty (nothing to say) or failed: try the next one.
    }
  }

  private dropHead(): void {
    this.queue.shift();
    this.o.onQueue(this.queued());
  }

  private overBudget(): boolean {
    const budget = this.o.config().limits.daily_char_budget;
    return budget > 0 && this.o.charsToday() >= budget;
  }
}
