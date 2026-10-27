import type { Item, PlaybackStatus } from "vodca-client";
import type { Logger } from "../platform/log.ts";
import type { Config } from "./config.ts";

/** Older captures never auto-play or chime. */
export const STALE_MS = 2 * 60_000;

export interface PolicyOptions {
  config: () => Config;
  log: Logger;
  status: () => PlaybackStatus;
  /** Characters synthesized today, for the daily budget. */
  charsToday: () => number;
  getItem: (id: string) => Item | undefined;
  play: (item: Item) => Promise<void>;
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
 * Spec 00, M6: capture policy. Never preempts: a reply that should auto-play waits in a FIFO
 * queue behind whatever is playing or paused, and starts when playback ends on its own. A stop
 * clears the queue. Only agent replies take part; spoken selections and `say` are user actions.
 */
export class Policy {
  private queue: string[] = [];
  private busy = false;

  private readonly o: PolicyOptions;

  constructor(opts: PolicyOptions) {
    this.o = opts;
  }

  queued(): string[] {
    return [...this.queue];
  }

  captured(item: Item, now = Date.now()): void {
    if (item.kind !== "reply") return;
    // Replies spooled while the daemon was down are not news: capture them, play nothing.
    if (now - Date.parse(item.received_at) > STALE_MS) return;
    const rule = ruleFor(this.o.config(), item.agent);
    const idle = this.idle();
    if (rule.autoPlay) {
      if (this.overBudget()) {
        this.o.log.info("policy: daily budget reached, not auto-playing", { id: item.id });
        return;
      }
      if (idle && this.queue.length === 0) {
        void this.start(item);
        return;
      }
      const max = this.o.config().limits.max_queue;
      if (this.queue.length >= max) {
        this.o.log.info("policy: queue full, captured only", { id: item.id, max });
        return;
      }
      this.queue.push(item.id);
      this.o.onQueue(this.queued());
      return;
    }
    if (rule.chime && idle) this.o.chime();
  }

  /** Playback status changed: a natural end moves the queue on. */
  statusChanged(prev: PlaybackStatus, next: PlaybackStatus): void {
    if (next === "ended" && prev !== "ended") void this.advance();
  }

  clear(): void {
    if (this.queue.length === 0) return;
    this.queue = [];
    this.o.onQueue([]);
  }

  private idle(): boolean {
    const s = this.o.status();
    return !this.busy && (s === "idle" || s === "ended");
  }

  private overBudget(): boolean {
    const budget = this.o.config().limits.daily_char_budget;
    return budget > 0 && this.o.charsToday() >= budget;
  }

  private async advance(): Promise<void> {
    while (this.queue.length) {
      const id = this.queue.shift() as string;
      this.o.onQueue(this.queued());
      const item = this.o.getItem(id);
      if (!item) continue; // pruned or deleted while waiting
      if (this.overBudget()) {
        this.o.log.info("policy: daily budget reached, queue cleared");
        this.clear();
        return;
      }
      await this.start(item);
      return;
    }
  }

  private async start(item: Item): Promise<void> {
    this.busy = true;
    try {
      await this.o.play(item);
    } catch (e) {
      this.o.log.warn("policy: auto-play failed", { id: item.id, error: String(e) });
    } finally {
      this.busy = false;
    }
  }
}
