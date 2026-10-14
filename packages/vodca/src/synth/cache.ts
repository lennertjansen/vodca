import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, unlinkSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { ensureDir, writeAtomic } from "../platform/fs.ts";
import type { Alignment, SynthRequest } from "./provider.ts";

export interface CachedSegment {
  pcm: Uint8Array;
  alignment: Alignment | null;
}

/**
 * Spec 05 cache. An entry is `<key>.pcm` plus `<key>.align.json` (or `<key>.noalign` when the
 * provider gave none). Written only for complete streams, read touches recency, evicted as a unit.
 */
export class SegmentCache {
  private readonly dir: string;
  private readonly maxBytes: number;

  constructor(dir: string, maxBytes = 500 * 1024 * 1024) {
    this.dir = dir;
    this.maxBytes = maxBytes;
    ensureDir(dir);
  }

  static key(providerId: string, req: Omit<SynthRequest, "signal">): string {
    return createHash("sha256")
      .update(
        [
          providerId,
          req.model,
          req.voice,
          req.format,
          req.text,
          req.previousText ?? "",
          req.nextText ?? "",
        ].join("\u0000"),
      )
      .digest("hex");
  }

  get(key: string): CachedSegment | null {
    const files = this.files(key);
    try {
      if (!existsSync(files.pcm)) return null;
      let alignment: Alignment | null = null;
      if (existsSync(files.align)) {
        alignment = JSON.parse(readFileSync(files.align, "utf8")) as Alignment;
        if (!Array.isArray(alignment.chars) || !Array.isArray(alignment.startMs)) return null;
      } else if (!existsSync(files.noalign)) {
        return null;
      }
      const pcm = readFileSync(files.pcm);
      const now = new Date();
      for (const f of Object.values(files)) if (existsSync(f)) utimesSync(f, now, now);
      return { pcm, alignment };
    } catch {
      return null;
    }
  }

  put(key: string, pcm: Uint8Array, alignment: Alignment | null): void {
    const files = this.files(key);
    if (alignment) writeAtomic(files.align, JSON.stringify(alignment));
    else writeAtomic(files.noalign, "");
    // pcm last: an entry only counts once its pcm exists.
    writeAtomic(files.pcm, pcm);
    this.prune();
  }

  prune(): void {
    const entries = new Map<string, { size: number; mtime: number }>();
    for (const name of readdirSync(this.dir)) {
      if (name.startsWith(".")) continue;
      const key = name.replace(/\.(pcm|align\.json|noalign)$/, "");
      const st = statSync(join(this.dir, name));
      const e = entries.get(key) ?? { size: 0, mtime: 0 };
      e.size += st.size;
      e.mtime = Math.max(e.mtime, st.mtimeMs);
      entries.set(key, e);
    }
    let total = [...entries.values()].reduce((s, e) => s + e.size, 0);
    if (total <= this.maxBytes) return;
    const byAge = [...entries.entries()].sort((a, b) => a[1].mtime - b[1].mtime);
    for (const [key, e] of byAge) {
      if (total <= this.maxBytes) break;
      for (const f of Object.values(this.files(key))) {
        try {
          unlinkSync(f);
        } catch {}
      }
      total -= e.size;
    }
  }

  private files(key: string) {
    return {
      pcm: join(this.dir, `${key}.pcm`),
      align: join(this.dir, `${key}.align.json`),
      noalign: join(this.dir, `${key}.noalign`),
    };
  }
}
