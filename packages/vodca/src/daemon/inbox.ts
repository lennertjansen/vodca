import { readdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { ulid } from "ulid";
import { type Item, ItemSchema, type ItemSummary } from "vodca-client";
import { ensureDir, writeAtomic } from "../platform/fs.ts";
import type { Logger } from "../platform/log.ts";

export interface InboxOptions {
  dir: string;
  maxItems?: number;
  maxAgeDays?: number;
  dedupeWindowMs?: number;
  log?: Logger;
}

/** Single-writer item store: one JSON file per item, in-memory index. */
export class Inbox {
  private readonly dir: string;
  private readonly maxItems: number;
  private readonly maxAgeMs: number;
  private readonly dedupeWindowMs: number;
  private readonly log: Logger | undefined;
  private items: Item[] = []; // newest first

  constructor(opts: InboxOptions) {
    this.dir = opts.dir;
    this.maxItems = opts.maxItems ?? 500;
    this.maxAgeMs = (opts.maxAgeDays ?? 14) * 86_400_000;
    this.dedupeWindowMs = opts.dedupeWindowMs ?? 10_000;
    this.log = opts.log;
    ensureDir(this.dir);
    this.load();
  }

  private load(): void {
    const loaded: Item[] = [];
    for (const name of readdirSync(this.dir)) {
      if (!name.endsWith(".json")) continue;
      try {
        loaded.push(ItemSchema.parse(JSON.parse(readFileSync(join(this.dir, name), "utf8"))));
      } catch (e) {
        this.log?.warn("inbox: unreadable item", { file: name, error: String(e) });
      }
    }
    loaded.sort((a, b) => (a.id < b.id ? 1 : -1));
    this.items = loaded;
    this.prune();
  }

  /** Returns the stored item, or null when it is a duplicate within the window. */
  add(partial: Omit<Item, "id" | "received_at">, receivedAt = new Date()): Item | null {
    const since = receivedAt.getTime() - this.dedupeWindowMs;
    const dup = this.items.find(
      (i) =>
        i.agent === partial.agent &&
        i.text_hash === partial.text_hash &&
        i.source.session_id === partial.source.session_id &&
        Date.parse(i.received_at) >= since,
    );
    if (dup) return null;
    const item: Item = {
      id: ulid(receivedAt.getTime()),
      received_at: receivedAt.toISOString(),
      ...partial,
    };
    writeAtomic(join(this.dir, `${item.id}.json`), JSON.stringify(item));
    this.items.unshift(item);
    this.prune();
    return item;
  }

  get(id: string): Item | undefined {
    return this.items.find((i) => i.id === id);
  }

  latest(): Item | undefined {
    return this.items[0];
  }

  list(limit = 20): ItemSummary[] {
    return this.items.slice(0, limit).map((i) => {
      const { text, text_hash: _h, ...rest } = i;
      return { ...rest, chars: [...text].length, preview: text.replace(/\s+/g, " ").slice(0, 120) };
    });
  }

  size(): number {
    return this.items.length;
  }

  prune(now = Date.now()): void {
    const keep: Item[] = [];
    for (const [idx, item] of this.items.entries()) {
      const tooOld = now - Date.parse(item.received_at) > this.maxAgeMs;
      if (idx >= this.maxItems || tooOld) {
        try {
          unlinkSync(join(this.dir, `${item.id}.json`));
        } catch {}
      } else keep.push(item);
    }
    this.items = keep;
  }

  /** For tests: the mtime of an item file. */
  fileStat(id: string) {
    return statSync(join(this.dir, `${id}.json`));
  }
}
