import { EventEmitter } from "node:events";
import type { Sink } from "./sink.ts";

interface Stream {
  sampleRate: number;
  chunks: { frame: number; pcm: Uint8Array }[];
  queuedEnd: number;
  position: number;
  rate: number;
  paused: boolean;
  ended: boolean;
  finished: boolean;
  /** After open or flush, the next enqueue sets the clock, like the helper. */
  retime: boolean;
}

/** Test sink with a virtual clock. Records every call; `advance(ms)` moves playback. */
export class FileSink extends EventEmitter implements Sink {
  readonly client = "file";
  readonly calls: string[] = [];
  readonly streams = new Map<string, Stream>();

  async open(streamId: string, sampleRate: number): Promise<void> {
    this.calls.push(`open ${streamId} ${sampleRate}`);
    this.streams.set(streamId, {
      sampleRate,
      chunks: [],
      queuedEnd: 0,
      position: 0,
      rate: 1,
      paused: false,
      ended: false,
      finished: false,
      retime: true,
    });
  }
  async enqueue(streamId: string, frame: number, pcm: Uint8Array): Promise<void> {
    const s = this.must(streamId);
    if (s.retime) {
      s.position = frame;
      s.retime = false;
      this.calls.push(`first-enqueue ${streamId} ${frame}`);
      if (!s.paused) this.emit("state", { streamId, state: "playing" });
    }
    s.chunks.push({ frame, pcm });
    s.queuedEnd = Math.max(s.queuedEnd, frame + pcm.length / 2);
  }
  async end(streamId: string): Promise<void> {
    this.calls.push(`end ${streamId}`);
    this.must(streamId).ended = true;
  }
  async flush(streamId: string): Promise<void> {
    this.calls.push(`flush ${streamId}`);
    const s = this.must(streamId);
    s.chunks = [];
    s.ended = false;
    s.finished = false;
    s.retime = true;
  }
  async pause(streamId: string): Promise<void> {
    this.calls.push(`pause ${streamId}`);
    const s = this.must(streamId);
    s.paused = true;
    this.emit("state", { streamId, state: "paused", reason: "user", frame: s.position });
  }
  async resume(streamId: string): Promise<void> {
    this.calls.push(`resume ${streamId}`);
    this.must(streamId).paused = false;
    this.emit("state", { streamId, state: "playing" });
  }
  async rate(streamId: string, value: number): Promise<number | null> {
    this.calls.push(`rate ${streamId} ${value}`);
    const s = this.must(streamId);
    s.rate = value;
    s.chunks = [];
    s.retime = true;
    return s.position;
  }
  async close(streamId: string): Promise<void> {
    this.calls.push(`close ${streamId}`);
    this.streams.delete(streamId);
  }

  /** Move the virtual clock. Emits position, and ended when the queue drains after end(). */
  advance(streamId: string, ms: number): void {
    const s = this.streams.get(streamId);
    if (!s || s.paused || s.finished) return;
    const frames = Math.round((ms / 1000) * s.sampleRate * s.rate);
    s.position = Math.min(s.queuedEnd, s.position + frames);
    this.emit("position", { streamId, frame: s.position, rate: s.rate, at: Date.now() });
    if (s.ended && s.position >= s.queuedEnd) {
      s.finished = true;
      this.emit("state", { streamId, state: "ended" });
    }
  }

  /** Simulate the output device disappearing: the queue is gone, the position is kept. */
  deviceLost(streamId: string): void {
    const s = this.must(streamId);
    s.paused = true;
    s.chunks = [];
    s.retime = true;
    this.emit("state", { streamId, state: "paused", reason: "device", frame: s.position });
  }

  /** Simulate the connection to the sink dropping. */
  disconnect(): void {
    this.emit("gone");
  }

  queuedAhead(streamId: string): number {
    const s = this.must(streamId);
    return s.queuedEnd - s.position;
  }

  pcm(streamId: string): Uint8Array {
    const s = this.must(streamId);
    const total = s.chunks.reduce((n, c) => n + c.pcm.length, 0);
    const out = new Uint8Array(total);
    let o = 0;
    for (const c of s.chunks) {
      out.set(c.pcm, o);
      o += c.pcm.length;
    }
    return out;
  }

  private must(streamId: string): Stream {
    const s = this.streams.get(streamId);
    if (!s) throw new Error(`unknown stream ${streamId}`);
    return s;
  }
}
