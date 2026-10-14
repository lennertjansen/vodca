import type { Logger } from "../platform/log.ts";
import { AudioBuffer } from "../synth/buffer.ts";
import { SegmentCache } from "../synth/cache.ts";
import { ProviderError, type SynthRequest, type TtsProvider } from "../synth/provider.ts";
import { appendLedger, type UsageTotals } from "./usage.ts";

export interface PieceRequest {
  itemId: string;
  segment: number;
  text: string;
  previousText?: string;
  nextText?: string;
}

export interface SynthesizerOptions {
  cache: SegmentCache;
  log: Logger;
  usagePath: string;
  onUsage?: () => void;
  provider: () => TtsProvider;
  voice: () => string;
  model: () => string;
  /** 0 = off. Spec 05. */
  dailyBudget: () => number;
  usage: () => UsageTotals;
  /** Backoff before each automatic retry. Spec 05: 0.5, 1, 2, 4 s. */
  retryDelaysMs?: number[];
}

/**
 * Spec 05. One buffer per cache key: served from the cache, shared with a request already in flight,
 * or a new provider request. Requests are never cancelled for playback reasons: aborts are billed in
 * full, so an unneeded request finishes into the cache instead. Only shutdown aborts.
 */
export class Synthesizer {
  private readonly o: SynthesizerOptions;
  private readonly inflight = new Map<string, AudioBuffer>();
  private readonly shutdownCtl = new AbortController();

  constructor(opts: SynthesizerOptions) {
    this.o = opts;
  }

  private request(piece: PieceRequest): Omit<SynthRequest, "signal"> {
    return {
      text: piece.text,
      voice: this.o.voice(),
      model: this.o.model(),
      format: "pcm_24000",
      ...(piece.previousText ? { previousText: piece.previousText } : {}),
      ...(piece.nextText ? { nextText: piece.nextText } : {}),
    };
  }

  /** Cached or in flight, without starting anything. */
  peek(piece: PieceRequest): AudioBuffer | null {
    const req = this.request(piece);
    const key = SegmentCache.key(this.o.provider().id, req);
    const live = this.inflight.get(key);
    if (live) return live;
    const cached = this.o.cache.get(key);
    return cached ? AudioBuffer.complete(key, cached.pcm, cached.alignment) : null;
  }

  get(piece: PieceRequest): AudioBuffer {
    const existing = this.peek(piece);
    if (existing) return existing;
    const provider = this.o.provider();
    const req = this.request(piece);
    const key = SegmentCache.key(provider.id, req);
    const buf = new AudioBuffer(key);
    const chars = [...piece.text].length;
    const budget = this.o.dailyBudget();
    if (budget > 0 && this.o.usage().chars_today + chars > budget) {
      buf.fail(new ProviderError("budget", `daily character budget of ${budget} reached`));
      return buf;
    }
    this.inflight.set(key, buf);
    void this.run(provider, req, piece, buf).finally(() => this.inflight.delete(key));
    return buf;
  }

  shutdown(): void {
    this.shutdownCtl.abort();
  }

  private async run(
    provider: TtsProvider,
    req: Omit<SynthRequest, "signal">,
    piece: PieceRequest,
    buf: AudioBuffer,
  ) {
    const delays = this.o.retryDelaysMs ?? [500, 1000, 2000, 4000];
    const chars = [...req.text].length;
    for (let attempt = 0; ; attempt++) {
      const t0 = performance.now();
      const stream = provider.synthesize({ ...req, signal: this.shutdownCtl.signal });
      try {
        for await (const chunk of stream) buf.append(chunk.pcm, chunk.alignment);
        const meta = await stream.meta.catch(() => null);
        this.ledger(
          piece,
          chars,
          meta?.credits ?? null,
          meta?.requestId ?? null,
          "ok",
          meta?.ttfbMs ?? null,
          t0,
        );
        this.o.cache.put(buf.key, buf.pcm(), buf.hasAlignment ? buf.alignment : null);
        buf.finish();
        return;
      } catch (e) {
        const err = e instanceof ProviderError ? e : new ProviderError("error", String(e));
        const meta = await stream.meta.catch(() => null);
        const status = this.shutdownCtl.signal.aborted
          ? "aborted"
          : err.beforeAccept
            ? "rejected"
            : "failed";
        this.ledger(
          piece,
          chars,
          meta?.credits ?? null,
          meta?.requestId ?? null,
          status,
          meta?.ttfbMs ?? null,
          t0,
        );
        const retryable = (err.kind === "limit" || err.kind === "error") && buf.frames === 0;
        if (retryable && attempt < delays.length && !this.shutdownCtl.signal.aborted) {
          this.o.log.info("synthesis retry", {
            item: piece.itemId,
            segment: piece.segment,
            kind: err.kind,
            attempt: attempt + 1,
          });
          await new Promise((r) => setTimeout(r, delays[attempt]));
          continue;
        }
        this.o.log.error("synthesis failed", {
          item: piece.itemId,
          segment: piece.segment,
          kind: err.kind,
          error: err.message,
          frames: buf.frames,
        });
        buf.fail(err);
        return;
      }
    }
  }

  private ledger(
    piece: PieceRequest,
    chars: number,
    credits: number | null,
    requestId: string | null,
    status: "ok" | "aborted" | "failed" | "rejected",
    ttfb: number | null,
    t0: number,
  ): void {
    try {
      appendLedger(this.o.usagePath, {
        ts: new Date().toISOString(),
        item_id: piece.itemId,
        segment: piece.segment,
        chars,
        credits,
        request_id: requestId,
        status,
        ttfb_ms: ttfb === null ? null : Math.round(ttfb),
        total_ms: Math.round(performance.now() - t0),
      });
      this.o.onUsage?.();
    } catch (e) {
      this.o.log.warn("usage ledger write failed", { error: String(e) });
    }
  }
}
