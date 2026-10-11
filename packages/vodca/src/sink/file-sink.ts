import { EventEmitter } from "node:events";
import type { Sink } from "./sink.ts";

interface Stream {
  sampleRate: number;
  chunks: { frame: number; pcm: Uint8Array }[];
  queuedFrames: number;
  position: number;
  rate: number;
  paused: boolean;
  ended: boolean;
  finished: boolean;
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
      queuedFrames: 0,
      position: 0,
      rate: 1,
      paused: false,
      ended: false,
      finished: false,
    });
  }
  async enqueue(streamId: string, frame: number, pcm: Uint8Array): Promise<void> {
    const s = this.must(streamId);
    s.chunks.push({ frame, pcm });
    s.queuedFrames = Math.max(s.queuedFrames, frame + pcm.length / 2);
    if (s.chunks.length === 1) {
      this.calls.push(`first-enqueue ${streamId} ${frame}`);
      this.emit("state", { streamId, state: "playing" });
    }
  }
  async end(streamId: string): Promise<void> {
    this.calls.push(`end ${streamId}`);
    this.must(streamId).ended = true;
  }
  async flush(streamId: string): Promise<void> {
    this.calls.push(`flush ${streamId}`);
    const s = this.must(streamId);
    s.chunks = [];
    s.queuedFrames = s.position;
    s.ended = false;
    s.finished = false;
  }
  async pause(streamId: string): Promise<void> {
    this.calls.push(`pause ${streamId}`);
    this.must(streamId).paused = true;
    this.emit("state", { streamId, state: "paused", reason: "user" });
  }
  async resume(streamId: string): Promise<void> {
    this.calls.push(`resume ${streamId}`);
    this.must(streamId).paused = false;
    this.emit("state", { streamId, state: "playing" });
  }
  async rate(streamId: string, value: number): Promise<void> {
    this.calls.push(`rate ${streamId} ${value}`);
    this.must(streamId).rate = value;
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
    s.position = Math.min(s.queuedFrames, s.position + frames);
    this.emit("position", { streamId, frame: s.position, rate: s.rate, at: Date.now() });
    if (s.ended && s.position >= s.queuedFrames) {
      s.finished = true;
      this.emit("state", { streamId, state: "ended" });
    }
  }

  /** Simulate the output device disappearing. */
  deviceLost(streamId: string): void {
    const s = this.must(streamId);
    s.paused = true;
    this.emit("state", { streamId, state: "paused", reason: "device" });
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
