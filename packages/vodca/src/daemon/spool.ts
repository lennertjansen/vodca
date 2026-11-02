import {
  existsSync,
  type FSWatcher,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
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
  /** Spec 00, M6: `[capture.sources.<agent>] enabled = false` drops that agent's replies. */
  accept?: (agent: string) => boolean;
}

const ULID_FILE = /^[0-9A-HJKMNP-TV-Z]{26}\.json$/;

/** Consumes envelope files in ULID order. Parsed ones become items keyed by the envelope ULID, bad ones go to quarantine. */
export class Spool {
  private readonly o: SpoolOptions;
  private watcher: FSWatcher | null = null;
  private timer: NodeJS.Timeout | null = null;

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

  /**
   * Quarantined payloads hold reply text too, so they get the inbox's limits: at most `maxAgeDays`
   * old and the newest `maxFiles`, each removed with its reason sidecar. Run with the hourly cleanup.
   */
  pruneQuarantine(now = Date.now(), opts: { maxAgeDays?: number; maxFiles?: number } = {}): number {
    const maxAge = (opts.maxAgeDays ?? 14) * 86_400_000;
    const maxFiles = opts.maxFiles ?? 500;
    let names: string[];
    try {
      names = readdirSync(this.o.quarantineDir).filter((n) => n.endsWith(".json"));
    } catch {
      return 0;
    }
    const byAge = names
      .map((n) => {
        try {
          return { n, t: statSync(join(this.o.quarantineDir, n)).mtimeMs };
        } catch {
          return { n, t: 0 };
        }
      })
      .sort((a, b) => b.t - a.t);
    let removed = 0;
    byAge.forEach(({ n, t }, i) => {
      if (i < maxFiles && now - t <= maxAge) return;
      // One file that cannot go must not stop the daemon or the rest of the cleanup; the next run
      // tries it again (review 14).
      try {
        rmSync(join(this.o.quarantineDir, n), { force: true });
        removed++;
      } catch (e) {
        this.o.log.warn("spool: cannot remove quarantined file", { file: n, error: String(e) });
        return;
      }
      try {
        rmSync(join(this.o.quarantineDir, `${n}.reason`), { force: true });
      } catch (e) {
        this.o.log.warn("spool: cannot remove quarantine reason", {
          file: `${n}.reason`,
          error: String(e),
        });
      }
    });
    // A reason whose payload is gone (an earlier run removed one but not the other) goes too.
    try {
      const all = new Set(readdirSync(this.o.quarantineDir));
      for (const f of all) {
        if (!f.endsWith(".json.reason") || all.has(f.slice(0, -".reason".length))) continue;
        try {
          rmSync(join(this.o.quarantineDir, f), { force: true });
        } catch (e) {
          this.o.log.warn("spool: cannot remove quarantine reason", { file: f, error: String(e) });
        }
      }
    } catch {}
    if (removed) this.o.log.info("spool: quarantine pruned", { removed });
    return removed;
  }

  /** Synchronous, so it cannot re-enter. Returns the number of items ingested. */
  drain(): number {
    let names: string[];
    try {
      names = readdirSync(this.o.dir)
        .filter((n) => n.endsWith(".json") && !n.startsWith("."))
        .sort();
    } catch (e) {
      this.o.log.warn("spool: cannot list", { error: String(e) });
      return 0;
    }
    let ingested = 0;
    for (const name of names) if (this.consume(name)) ingested++;
    return ingested;
  }

  private consume(name: string): boolean {
    const path = join(this.o.dir, name);
    if (!existsSync(path)) return false;
    let raw: string;
    try {
      raw = readFileSync(path, "utf8");
    } catch (e) {
      this.o.log.warn("spool: unreadable, will retry", { file: name, error: String(e) });
      return false;
    }
    // Validation and mapping: any failure here is the envelope's fault, so it is quarantined.
    let mapped: ReturnType<typeof mapEnvelope>;
    let receivedAt: Date;
    try {
      const parsed = EnvelopeSchema.safeParse(safeJson(raw));
      if (!parsed.success) {
        this.quarantine(
          name,
          path,
          `invalid envelope: ${parsed.error.issues[0]?.message ?? "unknown"}`,
        );
        return false;
      }
      mapped = mapEnvelope(parsed.data);
      receivedAt = new Date(parsed.data.received_at);
    } catch (e) {
      this.quarantine(name, path, `mapping failed: ${String(e)}`);
      return false;
    }
    if (!mapped.ok) {
      if (mapped.skip) {
        this.drop(name, path, mapped.reason);
        return false;
      }
      this.quarantine(name, path, mapped.reason);
      return false;
    }
    if (this.o.accept && !this.o.accept(mapped.item.agent)) {
      this.drop(name, path, `capture disabled for ${mapped.item.agent}`);
      return false;
    }
    // Persistence: failures here are the filesystem's, so the envelope stays for the next drain.
    let item: ReturnType<Inbox["add"]>;
    try {
      item = this.o.inbox.add(
        mapped.item,
        receivedAt,
        ULID_FILE.test(name) ? name.slice(0, 26) : undefined,
      );
      unlinkSync(path);
    } catch (e) {
      this.o.log.warn("spool: ingest failed, will retry", { file: name, error: String(e) });
      return false;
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

  private drop(name: string, path: string, reason: string): void {
    try {
      unlinkSync(path);
    } catch (e) {
      this.o.log.warn("spool: drop failed", { file: name, error: String(e) });
    }
    this.o.log.debug("spool: dropped", { file: name, reason });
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
