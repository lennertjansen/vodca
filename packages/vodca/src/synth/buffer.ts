import type { Alignment, ProviderError } from "./provider.ts";

/**
 * Audio for one synthesized piece, growing while the provider streams. Readers wait for frames
 * or the end. Holds s16le mono; an odd trailing byte from the provider is carried to the next chunk.
 */
export class AudioBuffer {
  readonly key: string;
  private parts: Uint8Array[] = [];
  private carry: number | null = null;
  frames = 0;
  readonly alignment: Alignment = { chars: [], startMs: [], endMs: [] };
  hasAlignment = false;
  done = false;
  error: ProviderError | null = null;
  private waiters: (() => void)[] = [];

  constructor(key: string) {
    this.key = key;
  }

  static complete(key: string, pcm: Uint8Array, alignment: Alignment | null): AudioBuffer {
    const b = new AudioBuffer(key);
    b.append(pcm, alignment ?? undefined);
    b.finish();
    return b;
  }

  append(pcm: Uint8Array, alignment?: Alignment): void {
    let bytes = pcm;
    if (this.carry !== null) {
      const joined = new Uint8Array(bytes.length + 1);
      joined[0] = this.carry;
      joined.set(bytes, 1);
      bytes = joined;
      this.carry = null;
    }
    if (bytes.length % 2 === 1) {
      this.carry = bytes[bytes.length - 1] ?? 0;
      bytes = bytes.subarray(0, bytes.length - 1);
    }
    if (bytes.length) {
      this.parts.push(bytes);
      this.frames += bytes.length / 2;
    }
    if (alignment) {
      this.hasAlignment = true;
      this.alignment.chars.push(...alignment.chars);
      this.alignment.startMs.push(...alignment.startMs);
      this.alignment.endMs.push(...alignment.endMs);
    }
    this.wake();
  }

  finish(): void {
    this.done = true;
    this.wake();
  }

  fail(e: ProviderError): void {
    this.error = e;
    this.done = true;
    this.wake();
  }

  /** Resolves when more than `frames` frames exist, more alignment chars than `chars` exist, or the buffer ended. */
  waitFor(frames: number, chars?: number): Promise<void> {
    const moreChars = chars !== undefined && this.alignment.chars.length > chars;
    if (this.frames > frames || moreChars || this.done) return Promise.resolve();
    return new Promise((r) => this.waiters.push(r));
  }

  /** Bytes for frames [from, from + count), clipped to what exists. */
  read(from: number, count: number): Uint8Array {
    const start = from * 2;
    const end = Math.min(this.frames, from + count) * 2;
    if (end <= start) return new Uint8Array(0);
    const out = new Uint8Array(end - start);
    let pos = 0;
    let written = 0;
    for (const p of this.parts) {
      const pEnd = pos + p.length;
      if (pEnd > start && pos < end) {
        const a = Math.max(start, pos) - pos;
        const b = Math.min(end, pEnd) - pos;
        out.set(p.subarray(a, b), written);
        written += b - a;
      }
      pos = pEnd;
      if (pos >= end) break;
    }
    return out;
  }

  pcm(): Uint8Array {
    return this.read(0, this.frames);
  }

  private wake(): void {
    const w = this.waiters;
    this.waiters = [];
    for (const r of w) r();
  }
}
