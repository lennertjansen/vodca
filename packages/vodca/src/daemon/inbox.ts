import { readdirSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { ulid } from "ulid";
import { type Anchor, type Item, ItemSchema, type ItemSummary } from "vodca-client";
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

  /**
   * Returns the stored item, or null when it is a duplicate: same id (replayed envelope),
   * or same agent, session and text within the dedupe window.
   */
  add(
    partial: Omit<Item, "id" | "received_at">,
    receivedAt = new Date(),
    id?: string,
    opts: { force?: boolean } = {},
  ): Item | null {
    if (id && this.items.some((i) => i.id === id)) return null;
    const since = receivedAt.getTime() - this.dedupeWindowMs;
    const dup =
      !opts.force &&
      this.items.find(
        (i) =>
          i.agent === partial.agent &&
          i.text_hash === partial.text_hash &&
          i.source.session_id === partial.source.session_id &&
          Date.parse(i.received_at) >= since,
      );
    if (dup) return null;
    const item: Item = {
      id: id ?? ulid(receivedAt.getTime()),
      received_at: receivedAt.toISOString(),
      ...partial,
    };
    writeAtomic(join(this.dir, `${item.id}.json`), JSON.stringify(item));
    // Newest first by id, the same order load() produces.
    const at = this.items.findIndex((i) => i.id < item.id);
    if (at < 0) this.items.push(item);
    else this.items.splice(at, 0, item);
    this.prune();
    return item;
  }

  /** Spec 06: persist the recovery anchor with the item. */
  setLastPosition(id: string, anchor: Anchor | null): void {
    const at = this.items.findIndex((i) => i.id === id);
    const item = this.items[at];
    if (!item) return;
    const next: Item = { ...item, last_position: anchor };
    this.items[at] = next;
    try {
      writeAtomic(join(this.dir, `${id}.json`), JSON.stringify(next));
    } catch (e) {
      this.log?.warn("inbox: could not persist position", { id, error: String(e) });
    }
  }

  get(id: string): Item | undefined {
    return this.items.find((i) => i.id === id);
  }

  /** Newest agent reply, ignoring spoken selections and manual text. */
  latestReply(): Item | undefined {
    return this.items.find((i) => i.kind === "reply");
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
}
