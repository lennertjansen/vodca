import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { ensureDir, writeAtomic } from "../platform/fs.ts";
import type { Alignment, SynthRequest } from "./provider.ts";

export interface CachedSegment {
  pcm: Uint8Array;
  alignment: Alignment | null;
}

/** Spec 05 cache: complete segments only, content addressed. */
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
    const pcmPath = join(this.dir, `${key}.pcm`);
    if (!existsSync(pcmPath)) return null;
    const alignPath = join(this.dir, `${key}.align.json`);
    const pcm = readFileSync(pcmPath);
    const alignment = existsSync(alignPath)
      ? (JSON.parse(readFileSync(alignPath, "utf8")) as Alignment)
      : null;
    return { pcm, alignment };
  }

  put(key: string, pcm: Uint8Array, alignment: Alignment | null): void {
    writeAtomic(join(this.dir, `${key}.pcm`), pcm);
    if (alignment) writeAtomic(join(this.dir, `${key}.align.json`), JSON.stringify(alignment));
    this.prune();
  }

  prune(): void {
    const files = readdirSync(this.dir)
      .filter((n) => !n.startsWith("."))
      .map((n) => {
        const st = statSync(join(this.dir, n));
        return { n, size: st.size, mtime: st.mtimeMs };
      });
    let total = files.reduce((s, f) => s + f.size, 0);
    if (total <= this.maxBytes) return;
    files.sort((a, b) => a.mtime - b.mtime);
    for (const f of files) {
      if (total <= this.maxBytes) break;
      try {
        unlinkSync(join(this.dir, f.n));
        total -= f.size;
      } catch {}
    }
  }
}
