import { appendFileSync } from "node:fs";
import type { Item, Playback } from "vodca-client";
import type { Logger } from "../platform/log.ts";
import type { Sink, SinkPosition, SinkStateEvent } from "../sink/sink.ts";
import type { Script } from "../speech/script.ts";
import { buildScript } from "../speech/script.ts";
import type { SegmentCache } from "../synth/cache.ts";
import { type Alignment, ProviderError, SAMPLE_RATE, type TtsProvider } from "../synth/provider.ts";
import type { StateStore } from "./state.ts";

export interface PlaybackOptions {
  state: StateStore;
  log: Logger;
  cache: SegmentCache;
  usagePath: string;
  onUsage?: () => void;
  provider: () => TtsProvider;
  sink: () => Sink | null;
  voice: () => string;
  model: () => string;
  /** How far ahead of the playhead synthesis may run, in segments. Spec 05: 1. */
  prefetch?: number;
  chunkFrames?: number;
}

interface SegmentAudio {
  startFrame: number;
  frames: number;
  alignment: Alignment | null;
}

interface Session {
  id: string;
  item: Item;
  script: Script;
  sink: Sink;
  abort: AbortController;
  segments: (SegmentAudio | null)[];
  nextFrame: number;
  playheadSegment: number;
  done: boolean;
}

/** Spec 06: owns the state machine, feeds the sink, drives lazy synthesis. */
export class PlaybackController {
  private readonly o: PlaybackOptions;
  private session: Session | null = null;
  private boundSink: Sink | null = null;
  private readonly onPosition = (p: SinkPosition) => this.handlePosition(p);
  private readonly onState = (s: SinkStateEvent) => this.handleSinkState(s);
  private readonly onGone = () => this.handleSinkGone();

  constructor(opts: PlaybackOptions) {
    this.o = opts;
  }

  /** Start playing an item from a segment. Replaces any current playback. */
  async play(item: Item, startSegment = 0): Promise<void> {
    const sink = this.o.sink();
    if (!sink) throw new NoSinkError();
    await this.stop();
    this.bind(sink);
    const script = buildScript(item.text);
    if (script.segments.length === 0) {
      this.o.state.update((s) => ({
        ...s,
        playback: { ...idlePlayback(), status: "ended", item_id: item.id },
      }));
      return;
    }
    const session: Session = {
      id: `${item.id}-${Date.now().toString(36)}`,
      item,
      script,
      sink,
      abort: new AbortController(),
      segments: script.segments.map(() => null),
      nextFrame: 0,
      playheadSegment: Math.min(startSegment, script.segments.length - 1),
      done: false,
    };
    this.session = session;
    this.o.state.update((s) => ({
      ...s,
      playback: {
        ...idlePlayback(),
        status: "loading",
        item_id: item.id,
        segment: session.playheadSegment,
      },
    }));
    await sink.open(session.id, SAMPLE_RATE);
    void this.feed(session, session.playheadSegment);
  }

  async pause(): Promise<void> {
    const s = this.session;
    if (!s || s.done) return;
    await s.sink.pause(s.id);
  }

  async resume(): Promise<void> {
    const s = this.session;
    if (!s || s.done) return;
    await s.sink.resume(s.id);
  }

  async toggle(): Promise<void> {
    const st = this.o.state.get().playback.status;
    if (st === "playing" || st === "loading") await this.pause();
    else if (st === "paused") await this.resume();
  }

  async stop(): Promise<void> {
    const s = this.session;
    if (!s) return;
    this.session = null;
    s.done = true;
    s.abort.abort();
    try {
      await s.sink.flush(s.id);
      await s.sink.close(s.id);
    } catch (e) {
      this.o.log.debug("sink close failed", { error: String(e) });
    }
    this.o.state.update((st) => ({ ...st, playback: idlePlayback() }));
  }

  current(): Session | null {
    return this.session;
  }

  private bind(sink: Sink): void {
    if (this.boundSink === sink) return;
    if (this.boundSink) {
      this.boundSink.off("position", this.onPosition);
      this.boundSink.off("state", this.onState);
      this.boundSink.off("gone", this.onGone);
    }
    this.boundSink = sink;
    sink.on("position", this.onPosition);
    sink.on("state", this.onState);
    sink.on("gone", this.onGone);
  }

  /** Sequential feeder: synthesize or load each segment, enqueue, gate on the playhead for laziness. */
  private async feed(session: Session, from: number): Promise<void> {
    const prefetch = this.o.prefetch ?? 1;
    const segs = session.script.segments;
    try {
      for (let k = from; k < segs.length; k++) {
        if (session.done) return;
        if (k > from + prefetch) await this.waitForPlayhead(session, k - prefetch);
        if (session.done) return;
        await this.produceSegment(session, k);
      }
      if (!session.done) await session.sink.end(session.id);
    } catch (e) {
      if (session.done) return;
      const err = e instanceof ProviderError ? e : new ProviderError("error", String(e));
      this.o.log.error("synthesis failed", {
        item: session.item.id,
        kind: err.kind,
        error: err.message,
      });
      const code =
        err.kind === "auth"
          ? "provider_auth"
          : err.kind === "limit"
            ? "provider_limit"
            : "provider_error";
      this.o.state.update((s) => ({
        ...s,
        playback: { ...s.playback, status: "error", error: { code, message: err.message } },
      }));
    }
  }

  private async produceSegment(session: Session, k: number): Promise<void> {
    const seg = session.script.segments[k];
    if (!seg) return;
    const provider = this.o.provider();
    const req = {
      text: seg.text,
      voice: this.o.voice(),
      model: this.o.model(),
      format: "pcm_24000" as const,
      ...(k > 0 && session.script.segments[k - 1]
        ? { previousText: tail(session.script.segments[k - 1]?.text ?? "") }
        : {}),
      ...(session.script.segments[k + 1]
        ? { nextText: head(session.script.segments[k + 1]?.text ?? "") }
        : {}),
    };
    const key = (this.o.cache.constructor as typeof SegmentCache).key(provider.id, req);
    const startFrame = session.nextFrame;
    const cached = this.o.cache.get(key);
    if (cached) {
      await this.enqueueAll(session, startFrame, cached.pcm);
      this.commit(session, k, {
        startFrame,
        frames: cached.pcm.length / 2,
        alignment: cached.alignment,
      });
      this.o.log.debug("segment from cache", { item: session.item.id, segment: k });
      return;
    }
    const stream = provider.synthesize({ ...req, signal: session.abort.signal });
    const parts: Uint8Array[] = [];
    const alignment: Alignment = { chars: [], startMs: [], endMs: [] };
    let hasAlignment = false;
    let frame = startFrame;
    const t0 = performance.now();
    let status = "ok";
    try {
      for await (const chunk of stream) {
        if (session.done) return;
        if (chunk.alignment) {
          hasAlignment = true;
          alignment.chars.push(...chunk.alignment.chars);
          alignment.startMs.push(...chunk.alignment.startMs);
          alignment.endMs.push(...chunk.alignment.endMs);
        }
        if (chunk.pcm.length === 0) continue;
        parts.push(chunk.pcm);
        await session.sink.enqueue(session.id, frame, chunk.pcm);
        frame += chunk.pcm.length / 2;
      }
    } catch (e) {
      status = e instanceof ProviderError ? e.kind : "error";
      throw e;
    } finally {
      const meta = await stream.meta.catch(() => null);
      this.ledger({
        ts: new Date().toISOString(),
        item_id: session.item.id,
        segment: k,
        chars: [...seg.text].length,
        cost: meta?.cost ?? null,
        request_id: meta?.requestId ?? null,
        status,
        ttfb_ms: meta ? Math.round(meta.ttfbMs) : null,
        total_ms: Math.round(performance.now() - t0),
      });
    }
    const pcm = concat(parts);
    this.o.cache.put(key, pcm, hasAlignment ? alignment : null);
    this.commit(session, k, {
      startFrame,
      frames: pcm.length / 2,
      alignment: hasAlignment ? alignment : null,
    });
  }

  private commit(session: Session, k: number, audio: SegmentAudio): void {
    session.segments[k] = audio;
    session.nextFrame = audio.startFrame + audio.frames;
  }

  private async enqueueAll(session: Session, startFrame: number, pcm: Uint8Array): Promise<void> {
    const chunkBytes = (this.o.chunkFrames ?? SAMPLE_RATE / 10) * 2;
    let frame = startFrame;
    for (let off = 0; off < pcm.length; off += chunkBytes) {
      if (session.done) return;
      const slice = pcm.subarray(off, Math.min(off + chunkBytes, pcm.length));
      await session.sink.enqueue(session.id, frame, slice);
      frame += slice.length / 2;
    }
  }

  private waitForPlayhead(session: Session, segment: number): Promise<void> {
    if (session.playheadSegment >= segment) return Promise.resolve();
    return new Promise((resolve) => {
      const check = () => {
        if (session.done || session.playheadSegment >= segment) {
          this.o.state.off("change", check);
          session.abort.signal.removeEventListener("abort", check);
          resolve();
        }
      };
      this.o.state.on("change", check);
      session.abort.signal.addEventListener("abort", check, { once: true });
    });
  }

  private handlePosition(p: SinkPosition): void {
    const s = this.session;
    if (!s || p.streamId !== s.id) return;
    const k = segmentAt(s, p.frame);
    const audio = k >= 0 ? s.segments[k] : null;
    const offsetCp = audio ? offsetInSegment(audio, p.frame) : 0;
    s.playheadSegment = Math.max(s.playheadSegment, k);
    this.o.state.update((st) => ({
      ...st,
      playback: {
        ...st.playback,
        segment: Math.max(k, 0),
        frame: p.frame,
        offset_cp: offsetCp,
        rate: p.rate,
      },
    }));
  }

  private handleSinkState(e: SinkStateEvent): void {
    const s = this.session;
    if (!s || e.streamId !== s.id) return;
    this.o.state.update((st) => {
      const pb: Playback = { ...st.playback };
      switch (e.state) {
        case "playing":
          pb.status = "playing";
          pb.paused_reason = null;
          break;
        case "buffering":
          pb.status = "loading";
          break;
        case "paused":
          pb.status = "paused";
          pb.paused_reason = e.reason ?? "user";
          break;
        case "ended":
          pb.status = "ended";
          s.done = true;
          break;
      }
      return { ...st, playback: pb };
    });
    if (e.state === "ended") {
      void s.sink.close(s.id).catch(() => {});
      this.session = null;
    }
  }

  private handleSinkGone(): void {
    const s = this.session;
    if (!s) return;
    s.done = true;
    s.abort.abort();
    this.session = null;
    this.o.state.update((st) => ({
      ...st,
      playback: { ...st.playback, status: "paused", paused_reason: "device" },
    }));
  }

  private ledger(entry: Record<string, unknown>): void {
    try {
      appendFileSync(this.o.usagePath, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
      this.o.onUsage?.();
    } catch (e) {
      this.o.log.warn("usage ledger write failed", { error: String(e) });
    }
  }
}

export class NoSinkError extends Error {
  constructor() {
    super("no audio sink connected");
    this.name = "NoSinkError";
  }
}

export function idlePlayback(): Playback {
  return {
    status: "idle",
    item_id: null,
    segment: 0,
    offset_cp: 0,
    frame: 0,
    rate: 1,
    paused_reason: null,
    error: null,
  };
}

function segmentAt(session: Session, frame: number): number {
  let found = -1;
  for (const [i, a] of session.segments.entries()) {
    if (a && a.startFrame <= frame) found = i;
  }
  return found;
}

function offsetInSegment(audio: SegmentAudio, frame: number): number {
  if (!audio.alignment) return 0;
  const ms = ((frame - audio.startFrame) / SAMPLE_RATE) * 1000;
  let idx = 0;
  const starts = audio.alignment.startMs;
  for (let i = 0; i < starts.length; i++) {
    if ((starts[i] ?? 0) <= ms) idx = i;
    else break;
  }
  return idx;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function tail(s: string, n = 300): string {
  const cps = [...s];
  return cps.slice(Math.max(0, cps.length - n)).join("");
}

function head(s: string, n = 300): string {
  return [...s].slice(0, n).join("");
}
