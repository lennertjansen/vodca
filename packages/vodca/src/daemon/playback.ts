import type { Anchor, Item, Playback, Position } from "vodca-client";
import type { Logger } from "../platform/log.ts";
import type { Sink, SinkPosition, SinkStateEvent } from "../sink/sink.ts";
import { renderedOf } from "../speech/chars.ts";
import { redactText } from "../speech/redact.ts";
import { itemOffset, resolveAnchor, type Script } from "../speech/script.ts";
import { sentenceStartAt } from "../speech/sentence.ts";
import type { AudioBuffer } from "../synth/buffer.ts";
import type { Alignment } from "../synth/provider.ts";
import { ProviderError, SAMPLE_RATE } from "../synth/provider.ts";
import type { StateStore } from "./state.ts";
import type { PieceRequest, Synthesizer } from "./synthesizer.ts";

export interface PlaybackOptions {
  state: StateStore;
  log: Logger;
  synth: Synthesizer;
  sink: () => Sink | null;
  getItem: (id: string) => Item | undefined;
  /** Speech script for an item under the current config. */
  scriptOf: (item: Item) => Script;
  /** Spec 04: a last redaction pass on every text field sent to the provider. Default on. */
  redact?: () => boolean;
  onPosition?: (p: Position) => void;
  /**
   * The sink played an item to its end (review 10). Not called for stop, seek past the end, an
   * item with nothing to say, or an error: only this moves the auto-play queue on.
   */
  onFinished?: (itemId: string) => void;
  persistAnchor?: (itemId: string, anchor: Anchor | null) => void;
  /** Spec 06: 100 ms chunks. */
  chunkFrames?: number;
  /** Spec 06: at most 3 s queued ahead of the last reported position. */
  aheadFrames?: number;
  /** Spec 05: synthesis at most one segment ahead of the one playing. */
  prefetch?: number;
  /** Spec 06: anchor persisted at most this often while playing. */
  anchorPersistMs?: number;
}

/** A run of stream frames that came from one piece of synthesized audio, in actual enqueue order. */
interface Range {
  streamStart: number;
  frames: number;
  segment: number;
  /** Segment code point where the piece's text starts (0 for a whole segment). */
  pieceStart: number;
  /** Frame inside the piece where this range starts. */
  pieceFrame: number;
  buf: AudioBuffer;
}

interface Session {
  id: string;
  item: Item;
  script: Script;
  sink: Sink;
  /** Bumped by every new feed; a feed loop exits when its generation is stale. */
  feedGen: number;
  feedStart: number;
  cursor: number;
  ranges: Range[];
  position: number;
  playheadSegment: number;
  done: boolean;
  wakers: (() => void)[];
}

/** A start at an exact frame inside known audio, used by seek and speed changes. */
interface ExactStart {
  buf: AudioBuffer;
  pieceStart: number;
  frame: number;
}

interface AnchorState extends Anchor {
  itemId: string;
}

class FeedError extends Error {
  readonly failure: ProviderError;
  readonly anchor: Anchor;
  constructor(cause: ProviderError, anchor: Anchor) {
    super(cause.message);
    this.failure = cause;
    this.anchor = anchor;
  }
}

const ERROR_CODES: Record<ProviderError["kind"], string> = {
  auth: "provider_auth",
  quota: "provider_quota",
  limit: "provider_limit",
  error: "provider_error",
  budget: "budget_exceeded",
};

/**
 * Spec 06. Owns the state machine, the active feed and the recovery anchor. Every mutation runs
 * through one queue, so a superseded play always closes its stream before the next one starts.
 */
export class PlaybackController {
  private readonly o: PlaybackOptions;
  private session: Session | null = null;
  private anchor: AnchorState | null = null;
  private boundSink: Sink | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private retired = false;
  private lastPersist = 0;
  private readonly onPosition = (p: SinkPosition) => this.handlePosition(p);
  private readonly onState = (s: SinkStateEvent) => this.handleSinkState(s);
  private readonly onGone = () => this.handleSinkGone();

  constructor(opts: PlaybackOptions) {
    this.o = opts;
  }

  // MARK: public API, all serialized

  /** Play an item from the start, or from an anchor inside it. Replaces any current playback. */
  play(item: Item, from?: Anchor): Promise<void> {
    return this.serial(async () => {
      await this.doPlay(item, from);
    });
  }

  /**
   * Auto-play (spec 00, M6): plays only if nothing is playing, starting or paused, decided inside
   * the command queue so a manual play that is still starting always wins (review 10).
   */
  playIfIdle(item: Item, from?: Anchor): Promise<"started" | "busy" | "empty"> {
    return this.serial(async () => {
      if (this.busy()) return "busy";
      return (await this.doPlay(item, from)) ? "started" : "empty";
    });
  }

  /**
   * Runs `fn` only if playback is free, decided inside the command queue: every play accepted
   * before this call has already run, so one still starting counts as busy (review 15).
   */
  whenIdle<T>(fn: () => T): Promise<T | null> {
    return this.serial(async () => (this.busy() ? null : fn()));
  }

  /** Restart on upgrade: true when idle, and from then on no new play starts (review 15). */
  async retire(): Promise<boolean> {
    const ok = await this.whenIdle(() => {
      this.retired = true;
      return true;
    });
    return ok === true;
  }

  private busy(): boolean {
    const st = this.o.state.get().playback.status;
    return (
      this.session !== null ||
      st === "playing" ||
      st === "loading" ||
      st === "paused" ||
      st === "error"
    );
  }

  /** False when the item renders to nothing to say. */
  private async doPlay(item: Item, from?: Anchor): Promise<boolean> {
    if (this.retired) throw new RestartingError();
    {
      const sink = this.o.sink();
      if (!sink) throw new NoSinkError();
      // Keep the outgoing item's place before anything replaces it.
      this.persistNow();
      await this.closeSession();
      this.bind(sink);
      const script = this.o.scriptOf(item);
      if (script.segments.length === 0) {
        this.setPlayback({ ...idlePlayback(this.speed()), status: "ended", item_id: item.id });
        return false;
      }
      const session: Session = {
        id: `${item.id}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        item,
        script,
        sink,
        feedGen: 0,
        feedStart: 0,
        cursor: 0,
        ranges: [],
        position: 0,
        playheadSegment: 0,
        done: false,
        wakers: [],
      };
      this.session = session;
      const start = from ? resolveAnchor(script, from) : { segment: 0, text_cp: 0, offset_cp: 0 };
      this.setAnchor({ itemId: item.id, ...start }, false);
      await sink.open(session.id, SAMPLE_RATE);
      const rate = this.speed();
      if (rate !== 1) await sink.rate(session.id, rate);
      this.startFeed(session, start.segment, start.text_cp, false);
      return true;
    }
  }

  pause(): Promise<void> {
    return this.serial(() => this.doPause());
  }

  private async doPause(): Promise<void> {
    const s = this.session;
    const st = this.o.state.get().playback.status;
    if (!s || s.done || (st !== "playing" && st !== "loading")) return;
    await s.sink.pause(s.id);
    this.persistNow();
  }

  /** Never automatic. Replays from the anchor whenever the sink no longer holds the audio. */
  resume(): Promise<void> {
    return this.serial(() => this.doResume());
  }

  private async doResume(): Promise<void> {
    const pb = this.o.state.get().playback;
    const s = this.session;
    if (s && !s.done) {
      if (pb.status === "paused" && pb.paused_reason === "user") {
        await s.sink.resume(s.id);
        return;
      }
      if (pb.status === "paused" || pb.status === "error") {
        const a = this.anchor && this.anchor.itemId === s.item.id ? this.anchor : null;
        await s.sink.resume(s.id);
        this.startFeed(s, a?.segment ?? 0, a?.text_cp ?? 0, true);
      }
      return;
    }
    if (pb.status !== "paused" && pb.status !== "error") return;
    const a = this.anchor;
    const item = a ? this.o.getItem(a.itemId) : undefined;
    if (!a || !item) return;
    const { itemId: _, ...from } = a;
    await this.doPlay(item, from);
  }

  toggle(
    fallback?: () => { item: Item; from?: Anchor | undefined } | null,
  ): Promise<"paused" | "resumed" | "started" | "none"> {
    return this.serial(async () => {
      const st = this.o.state.get().playback.status;
      if (st === "playing" || st === "loading") {
        await this.doPause();
        return "paused";
      }
      if (st === "paused" || st === "error") {
        await this.doResume();
        return "resumed";
      }
      const pick = fallback?.();
      if (!pick) return "none";
      await this.doPlay(pick.item, pick.from);
      return "started";
    });
  }

  /**
   * Spec 06 seek. `segment` + `offsetCp` (item code point) is exact, synthesizing the target if needed.
   * `bySeconds` is source time, rate independent: exact inside synthesized audio, otherwise it lands at
   * the start of the next unsynthesized segment and reports `approximate`.
   */
  seek(target: {
    segment?: number;
    offsetCp?: number;
    bySeconds?: number;
  }): Promise<{ approximate: boolean }> {
    return this.serial(async () => {
      const s = this.session;
      if (!s || s.done) throw new InvalidPositionError("nothing is playing");
      const segs = s.script.segments;
      if (target.bySeconds === undefined) {
        const k = target.segment ?? this.o.state.get().playback.segment;
        if (!Number.isInteger(k) || k < 0 || k >= segs.length)
          throw new InvalidPositionError(`no segment ${k}`);
        const seg = segs[k];
        const item = Math.max(
          seg?.src_start ?? 0,
          Math.min(target.offsetCp ?? seg?.src_start ?? 0, (seg?.src_end ?? 1) - 1),
        );
        const textCp = target.offsetCp === undefined ? 0 : renderedOf(seg?.spans ?? [], item);
        this.startFeed(
          s,
          k,
          Math.min(textCp, Math.max(0, [...(seg?.text ?? "")].length - 1)),
          true,
        );
        return { approximate: false };
      }
      const at = this.locateFrame(s, s.position);
      if (!at) {
        this.startFeed(s, s.playheadSegment, 0, true);
        return { approximate: true };
      }
      let k = at.range.segment;
      let buf = at.range.buf;
      let pieceStart = at.range.pieceStart;
      let frame = at.pieceFrame + Math.round(target.bySeconds * SAMPLE_RATE);
      while (frame < 0) {
        // Back into the previous segment's whole audio, if it exists.
        const prev = k > 0 ? this.o.synth.peek(this.piece(s, k - 1)) : null;
        if (!prev?.done || prev.error) {
          this.startFeed(s, k, pieceStart, true);
          return { approximate: k > 0 || frame < -1 };
        }
        k--;
        frame += prev.frames;
        buf = prev;
        pieceStart = 0;
      }
      while (frame >= buf.frames) {
        if (!buf.done) {
          // Inside a segment still streaming: wait for it, the target will exist shortly.
          await buf.waitFor(frame);
          continue;
        }
        if (k + 1 >= segs.length) {
          await this.closeSession();
          this.setPlayback({ ...this.o.state.get().playback, status: "ended" });
          return { approximate: false };
        }
        const next = this.o.synth.peek(this.piece(s, k + 1));
        frame -= buf.frames;
        k++;
        if (!next?.done || next.error) {
          this.startFeed(s, k, 0, true);
          return { approximate: true };
        }
        buf = next;
        pieceStart = 0;
      }
      this.startFeed(s, k, pieceStart + charForFrame(buf.alignment, frame), true, {
        buf,
        pieceStart,
        frame,
      });
      return { approximate: false };
    });
  }

  /** Speed change: the sink freezes at an exact frame and the daemon refeeds from it. Sticks across items. */
  rate(value: number): Promise<void> {
    return this.serial(() => this.applyRate(value));
  }

  private async applyRate(value: number): Promise<void> {
    {
      this.setPlayback({ ...this.o.state.get().playback, rate: value });
      const s = this.session;
      if (!s || s.done) return;
      const frozen = await s.sink.rate(s.id, value);
      const at = this.locateFrame(s, frozen ?? s.position);
      if (!at) {
        this.startFeed(s, s.playheadSegment, 0, true);
        return;
      }
      const { range, pieceFrame } = at;
      this.startFeed(
        s,
        range.segment,
        range.pieceStart + charForFrame(range.buf.alignment, pieceFrame),
        true,
        {
          buf: range.buf,
          pieceStart: range.pieceStart,
          frame: pieceFrame,
        },
      );
    }
  }

  /** Next speed step up or down. Outside the list (set with `vodca rate`), a step never moves the wrong way. */
  step(direction: 1 | -1, steps: number[]): Promise<number> {
    // Read, choose and apply in one queued operation, so quick presses never compute the same step.
    return this.serial(async () => {
      const now = this.speed();
      const sorted = [...new Set(steps)].sort((a, b) => a - b);
      const next =
        direction > 0
          ? (sorted.find((v) => v > now + 1e-3) ?? now)
          : (sorted.findLast((v) => v < now - 1e-3) ?? now);
      if (next !== now) await this.applyRate(next);
      return next;
    });
  }

  /** Always ends idle. The anchor is kept so `play` can pick up where this stopped. */
  stop(): Promise<void> {
    return this.serial(async () => {
      await this.closeSession();
      this.persistNow();
      this.setPlayback(idlePlayback(this.speed()));
    });
  }

  /** The anchor restored after a daemon restart. */
  restoreAnchor(itemId: string, anchor: Anchor): void {
    this.anchor = { itemId, ...anchor };
  }

  anchorFor(itemId: string): Anchor | null {
    if (!this.anchor || this.anchor.itemId !== itemId) return null;
    const { itemId: _, ...a } = this.anchor;
    return a;
  }

  current(): Session | null {
    return this.session;
  }

  /** Waits for every queued mutation. For tests and shutdown. */
  idle(): Promise<void> {
    return this.chain.then(
      () => {},
      () => {},
    );
  }

  // MARK: internals

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => {});
    return run;
  }

  private speed(): number {
    return this.o.state.get().playback.rate;
  }

  private async closeSession(): Promise<void> {
    const s = this.session;
    if (!s) return;
    this.session = null;
    s.done = true;
    s.feedGen++;
    this.wake(s);
    try {
      await s.sink.flush(s.id);
      await s.sink.close(s.id);
    } catch (e) {
      this.o.log.debug("sink close failed", { error: String(e) });
    }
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

  /** New feed from (segment, segment code point). With `flush`, the sink drops what it holds first. */
  private startFeed(
    s: Session,
    segment: number,
    textCp: number,
    flush: boolean,
    exact?: ExactStart,
  ): void {
    s.feedGen++;
    const gen = s.feedGen;
    this.wake(s);
    s.feedStart = s.cursor;
    s.position = s.cursor;
    s.ranges = [];
    s.playheadSegment = segment;
    const seg = s.script.segments[segment];
    const offset = seg ? itemOffset(seg, textCp) : 0;
    this.setPlayback({
      ...this.o.state.get().playback,
      status: "loading",
      item_id: s.item.id,
      segment,
      // Exact starts know their frame; otherwise the first position report fills it in.
      frame: exact?.frame ?? 0,
      offset_cp: offset,
      paused_reason: null,
      error: null,
    });
    void (async () => {
      if (flush) await s.sink.flush(s.id).catch(() => {});
      await this.feed(s, gen, segment, textCp, exact);
    })();
  }

  private stale(s: Session, gen: number): boolean {
    return s.done || s.feedGen !== gen;
  }

  private piece(s: Session, segment: number, from = 0): PieceRequest {
    const segs = s.script.segments;
    const seg = segs[segment];
    const text = [...(seg?.text ?? "")];
    const prev = from > 0 ? text.slice(0, from) : [...(segs[segment - 1]?.text ?? "")];
    const next = [...(segs[segment + 1]?.text ?? "")];
    const out = {
      text: text.slice(from).join(""),
      prev: prev.slice(Math.max(0, prev.length - 300)).join(""),
      next: next.slice(0, 300).join(""),
    };
    if (this.o.redact?.() ?? true) {
      for (const k of ["text", "prev", "next"] as const) {
        const clean = redactText(out[k]);
        // Rendering redacts first; reaching this means a rule let a key through.
        if (clean !== out[k])
          this.o.log.warn("key redacted at the provider boundary", { segment, field: k });
        out[k] = clean;
      }
    }
    const { prev: prevTail, next: nextHead } = out;
    return {
      itemId: s.item.id,
      segment,
      text: out.text,
      ...(prevTail ? { previousText: prevTail } : {}),
      ...(nextHead ? { nextText: nextHead } : {}),
    };
  }

  /** Finds or starts the audio for (segment, code point) and the frame inside it to start from. */
  private async locate(
    s: Session,
    segment: number,
    textCp: number,
  ): Promise<{ buf: AudioBuffer; pieceStart: number; startFrame: number }> {
    const whole = this.o.synth.peek(this.piece(s, segment));
    if (textCp === 0)
      return {
        buf: whole ?? this.o.synth.get(this.piece(s, segment)),
        pieceStart: 0,
        startFrame: 0,
      };
    if (whole) {
      const frame = await frameForChar(whole, textCp);
      if (frame !== null) return { buf: whole, pieceStart: 0, startFrame: frame };
    }
    // Not synthesized: speak from the start of the sentence containing the target (spec 05 and 06).
    const seg = s.script.segments[segment];
    const from = sentenceStartAt(seg?.text ?? "", textCp);
    const buf =
      from === 0
        ? this.o.synth.get(this.piece(s, segment))
        : this.o.synth.get(this.piece(s, segment, from));
    const frame = await frameForChar(buf, textCp - from);
    return { buf, pieceStart: from, startFrame: frame ?? 0 };
  }

  private async feed(
    s: Session,
    gen: number,
    segment: number,
    textCp: number,
    exact?: ExactStart,
  ): Promise<void> {
    const prefetch = this.o.prefetch ?? 1;
    const chunk = this.o.chunkFrames ?? SAMPLE_RATE / 10;
    let k = segment;
    let c = textCp;
    try {
      for (; k < s.script.segments.length; k++, c = 0) {
        if (this.stale(s, gen)) return;
        if (k > segment) await this.waitForPlayhead(s, gen, k - prefetch);
        if (this.stale(s, gen)) return;
        const { buf, pieceStart, startFrame } =
          k === segment && exact
            ? { ...exact, startFrame: exact.frame }
            : await this.locate(s, k, c);
        if (this.stale(s, gen)) return;
        void this.prefetchAfter(s, gen, k, prefetch);
        if (buf.error && buf.frames <= startFrame)
          throw new FeedError(buf.error, this.anchorAt(s, k, c));
        let f = startFrame;
        for (;;) {
          if (this.stale(s, gen)) return;
          if (f < buf.frames) {
            await this.backpressure(s, gen);
            if (this.stale(s, gen)) return;
            const bytes = buf.read(f, chunk);
            const n = bytes.length / 2;
            this.addRange(s, {
              streamStart: s.cursor,
              frames: n,
              segment: k,
              pieceStart,
              pieceFrame: f,
              buf,
            });
            const at = s.cursor;
            s.cursor += n;
            f += n;
            await s.sink.enqueue(s.id, at, bytes);
            continue;
          }
          if (buf.done) {
            if (buf.error) {
              // Spec 05: recover from the last complete sentence actually heard, never the queued end.
              // Queued audio is dropped so the resumed feed cannot overlap it.
              const at = this.locateFrame(s, s.position);
              const heardCp = at
                ? at.range.pieceStart + charForFrame(at.range.buf.alignment, at.pieceFrame)
                : c;
              const heardSeg = at ? at.range.segment : k;
              const restart = sentenceStartAt(s.script.segments[heardSeg]?.text ?? "", heardCp);
              await s.sink.flush(s.id).catch(() => {});
              throw new FeedError(buf.error, this.anchorAt(s, heardSeg, restart));
            }
            break;
          }
          await buf.waitFor(f);
        }
      }
      if (!this.stale(s, gen)) await s.sink.end(s.id);
    } catch (e) {
      if (this.stale(s, gen)) return;
      const fe =
        e instanceof FeedError
          ? e
          : new FeedError(new ProviderError("error", String(e)), this.anchorAt(s, k, c));
      this.o.log.error("playback stopped by an error", {
        item: s.item.id,
        kind: fe.failure.kind,
        error: fe.failure.message,
      });
      this.setAnchor({ itemId: s.item.id, ...fe.anchor }, true);
      this.setPlayback({
        ...this.o.state.get().playback,
        status: "error",
        error: { code: ERROR_CODES[fe.failure.kind], message: fe.failure.message },
      });
    }
  }

  /** Spec 05: once segment k plays, the next `prefetch` segments may be synthesized, independent of the feed. */
  private async prefetchAfter(s: Session, gen: number, k: number, prefetch: number): Promise<void> {
    await this.waitForPlayhead(s, gen, k);
    if (this.stale(s, gen)) return;
    for (let j = k + 1; j <= k + prefetch && j < s.script.segments.length; j++)
      this.o.synth.get(this.piece(s, j));
  }

  private anchorAt(s: Session, segment: number, textCp: number): Anchor {
    const seg = s.script.segments[segment];
    return { segment, text_cp: textCp, offset_cp: seg ? itemOffset(seg, textCp) : 0 };
  }

  private addRange(s: Session, r: Range): void {
    const last = s.ranges.at(-1);
    if (
      last &&
      last.buf === r.buf &&
      last.segment === r.segment &&
      last.streamStart + last.frames === r.streamStart &&
      last.pieceFrame + last.frames === r.pieceFrame
    ) {
      last.frames += r.frames;
    } else s.ranges.push(r);
  }

  private async backpressure(s: Session, gen: number): Promise<void> {
    const ahead = this.o.aheadFrames ?? SAMPLE_RATE * 3;
    while (!this.stale(s, gen) && s.cursor - Math.max(s.position, s.feedStart) >= ahead)
      await this.nextWake(s);
  }

  private async waitForPlayhead(s: Session, gen: number, segment: number): Promise<void> {
    while (!this.stale(s, gen) && s.playheadSegment < segment) await this.nextWake(s);
  }

  private nextWake(s: Session): Promise<void> {
    return new Promise((r) => s.wakers.push(r));
  }

  private wake(s: Session): void {
    const w = s.wakers;
    s.wakers = [];
    for (const r of w) r();
  }

  private locateFrame(s: Session, frame: number): { range: Range; pieceFrame: number } | null {
    let found: Range | null = null;
    for (const r of s.ranges) {
      if (r.streamStart <= frame) found = r;
      else break;
    }
    if (!found) return null;
    const into = Math.min(frame - found.streamStart, Math.max(0, found.frames - 1));
    return { range: found, pieceFrame: found.pieceFrame + into };
  }

  private handlePosition(p: SinkPosition): void {
    const s = this.session;
    if (!s || p.streamId !== s.id || p.frame < s.feedStart) return;
    s.position = p.frame;
    this.wake(s);
    const at = this.locateFrame(s, p.frame);
    if (!at) return;
    const { range, pieceFrame } = at;
    const textCp = range.pieceStart + charForFrame(range.buf.alignment, pieceFrame);
    const seg = s.script.segments[range.segment];
    const offset = seg ? itemOffset(seg, textCp) : 0;
    s.playheadSegment = Math.max(s.playheadSegment, range.segment);
    this.wake(s);
    this.setAnchor(
      { itemId: s.item.id, segment: range.segment, text_cp: textCp, offset_cp: offset },
      false,
    );
    this.setPlayback({
      ...this.o.state.get().playback,
      segment: range.segment,
      frame: pieceFrame,
      offset_cp: offset,
      rate: this.speed(),
    });
    this.o.onPosition?.({
      item_id: s.item.id,
      segment: range.segment,
      frame: pieceFrame,
      offset_cp: offset,
      rate: this.speed(),
      at: p.at,
    });
  }

  private handleSinkState(e: SinkStateEvent): void {
    const s = this.session;
    if (!s || e.streamId !== s.id) return;
    if (e.state === "paused" && e.frame !== undefined && e.frame >= s.feedStart) {
      this.handlePosition({
        streamId: e.streamId,
        frame: e.frame,
        rate: this.speed(),
        at: Date.now(),
      });
    }
    const pb: Playback = { ...this.o.state.get().playback };
    if (pb.status === "error" && e.state !== "paused" && e.state !== "ended") return;
    switch (e.state) {
      case "playing":
        if (pb.status === "paused" && pb.paused_reason !== "user") return; // device loss waits for an explicit resume
        pb.status = "playing";
        pb.paused_reason = null;
        break;
      case "buffering":
        if (pb.status === "paused") return;
        pb.status = "loading";
        break;
      case "paused":
        pb.status = "paused";
        pb.paused_reason = e.reason ?? "user";
        this.persistNow();
        break;
      case "ended":
        pb.status = "ended";
        s.done = true;
        this.session = null;
        this.anchor = null;
        this.o.persistAnchor?.(s.item.id, null);
        void s.sink.close(s.id).catch(() => {});
        break;
    }
    this.setPlayback(pb);
    if (e.state === "ended") this.o.onFinished?.(s.item.id);
  }

  private handleSinkGone(): void {
    const s = this.session;
    if (!s) return;
    s.done = true;
    s.feedGen++;
    this.wake(s);
    this.session = null;
    this.persistNow();
    const st = this.o.state.get().playback.status;
    if (st === "idle" || st === "ended") return;
    this.setPlayback({ ...this.o.state.get().playback, status: "paused", paused_reason: "device" });
  }

  private setPlayback(pb: Playback): void {
    this.o.state.update((st) => ({ ...st, playback: pb }));
  }

  private setAnchor(a: AnchorState, persist: boolean): void {
    this.anchor = a;
    const now = Date.now();
    if (persist || now - this.lastPersist >= (this.o.anchorPersistMs ?? 5000)) this.persistNow();
  }

  private persistNow(): void {
    if (!this.anchor) return;
    this.lastPersist = Date.now();
    const { itemId, ...a } = this.anchor;
    this.o.persistAnchor?.(itemId, a);
  }
}

export class InvalidPositionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidPositionError";
  }
}

export class RestartingError extends Error {
  constructor() {
    super("restarting on a new build");
    this.name = "RestartingError";
  }
}

export class NoSinkError extends Error {
  constructor() {
    super("no audio sink connected");
    this.name = "NoSinkError";
  }
}

export function idlePlayback(rate = 1): Playback {
  return {
    status: "idle",
    item_id: null,
    segment: 0,
    offset_cp: 0,
    frame: 0,
    rate,
    paused_reason: null,
    error: null,
  };
}

/** Last alignment character whose start is at or before the frame. */
export function charForFrame(a: Alignment, frame: number): number {
  const ms = (frame / SAMPLE_RATE) * 1000;
  let lo = 0;
  let hi = a.startMs.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((a.startMs[mid] ?? 0) <= ms) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best;
}

/** Frame where character `cp` of the piece starts, once alignment reaches it. Null if it never does. */
export async function frameForChar(buf: AudioBuffer, cp: number): Promise<number | null> {
  if (cp <= 0) return 0;
  while (buf.alignment.chars.length <= cp && !buf.done)
    await buf.waitFor(Number.MAX_SAFE_INTEGER, cp);
  const ms = buf.alignment.startMs[cp];
  if (ms === undefined) return null;
  return Math.round((ms / 1000) * SAMPLE_RATE);
}
