import {
  existsSync,
  type FSWatcher,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  watch,
} from "node:fs";
import { join } from "node:path";
import { EnvelopeSchema } from "vodca-client";
import { ensureDir, writeAtomic } from "../platform/fs.ts";
import type { Logger } from "../platform/log.ts";
import { mapEnvelope } from "./agents/index.ts";
import type { Inbox } from "./inbox.ts";

export interface SpoolOptions {
  dir: string;
  quarantineDir: string;
  inbox: Inbox;
  log: Logger;
  pollMs?: number;
  onItem?: (id: string) => void;
}

/** Consumes envelope files in ULID order. Parsed ones become items, bad ones go to quarantine. */
export class Spool {
  private readonly o: SpoolOptions;
  private watcher: FSWatcher | null = null;
  private timer: NodeJS.Timeout | null = null;
  private draining = false;
  private again = false;

  constructor(opts: SpoolOptions) {
    this.o = opts;
    ensureDir(opts.dir);
    ensureDir(opts.quarantineDir);
  }

  start(): void {
    try {
      this.watcher = watch(this.o.dir, () => this.drain());
    } catch (e) {
      this.o.log.warn("spool: fs.watch failed, polling only", { error: String(e) });
    }
    this.timer = setInterval(() => this.drain(), this.o.pollMs ?? 5000);
    this.drain();
  }

  stop(): void {
    this.watcher?.close();
    if (this.timer) clearInterval(this.timer);
  }

  /** Returns the number of items ingested. Serialized: concurrent calls coalesce. */
  drain(): number {
    if (this.draining) {
      this.again = true;
      return 0;
    }
    this.draining = true;
    let ingested = 0;
    try {
      do {
        this.again = false;
        const names = readdirSync(this.o.dir)
          .filter((n) => n.endsWith(".json") && !n.startsWith("."))
          .sort();
        for (const name of names) {
          if (this.consume(name)) ingested++;
        }
      } while (this.again);
    } finally {
      this.draining = false;
    }
    return ingested;
  }

  private consume(name: string): boolean {
    const path = join(this.o.dir, name);
    if (!existsSync(path)) return false;
    let raw: string;
    try {
      raw = readFileSync(path, "utf8");
    } catch (e) {
      this.o.log.warn("spool: unreadable", { file: name, error: String(e) });
      return false;
    }
    const parsed = EnvelopeSchema.safeParse(safeJson(raw));
    if (!parsed.success) {
      this.quarantine(
        name,
        path,
        `invalid envelope: ${parsed.error.issues[0]?.message ?? "unknown"}`,
      );
      return false;
    }
    const mapped = mapEnvelope(parsed.data);
    if (!mapped.ok) {
      this.quarantine(name, path, mapped.reason);
      return false;
    }
    const item = this.o.inbox.add(mapped.item, new Date(parsed.data.received_at));
    try {
      unlinkSync(path);
    } catch (e) {
      this.o.log.warn("spool: cleanup failed", { file: name, error: String(e) });
    }
    if (!item) {
      this.o.log.info("spool: duplicate dropped", { file: name });
      return false;
    }
    this.o.log.info("spool: item ingested", {
      id: item.id,
      agent: item.agent,
      chars: [...item.text].length,
    });
    this.o.onItem?.(item.id);
    return true;
  }

  private quarantine(name: string, path: string, reason: string): void {
    try {
      renameSync(path, join(this.o.quarantineDir, name));
      writeAtomic(join(this.o.quarantineDir, `${name}.reason`), `${reason}\n`);
    } catch (e) {
      this.o.log.warn("spool: quarantine failed", { file: name, error: String(e) });
    }
    this.o.log.warn("spool: quarantined", { file: name, reason });
  }
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}
