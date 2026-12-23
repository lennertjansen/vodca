import type { Logger } from "../platform/log.ts";
import { AudioBuffer } from "../synth/buffer.ts";
import { SegmentCache } from "../synth/cache.ts";
import { ProviderError, type SynthRequest, type TtsProvider } from "../synth/provider.ts";
import { appendLedger, type LedgerEntry, type UsageTotals } from "./usage.ts";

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
  onUsage?: (entry: LedgerEntry) => void;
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
 * or a new provider request. Provider attempts run one at a time. Characters are reserved against the
 * daily budget when a request is admitted and settled when the ledger line is written, so two
 * requests can never both fit into the remaining budget. Requests are never cancelled for playback
 * reasons: aborts are billed in full, so an unneeded request finishes into the cache instead.
 */
export class Synthesizer {
  private readonly o: SynthesizerOptions;
  private readonly inflight = new Map<string, AudioBuffer>();
  private readonly shutdownCtl = new AbortController();
  private readonly tasks = new Set<Promise<void>>();
  private queue: Promise<void> = Promise.resolve();
  /** Characters admitted but not yet in the ledger. */
  private reserved = 0;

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
    if (this.shutdownCtl.signal.aborted) {
      buf.fail(new ProviderError("error", "daemon shutting down"));
      return buf;
    }
    const chars = [...piece.text].length;
    if (!this.reserve(chars, buf)) return buf;
    this.inflight.set(key, buf);
    // One provider attempt at a time; a failed predecessor never blocks the queue.
    const task = this.queue
      .then(() => this.run(provider, req, piece, buf, chars))
      .catch((e) => {
        this.o.log.error("synthesis task crashed", { error: String(e) });
        buf.fail(new ProviderError("error", String(e)));
      })
      .finally(() => {
        this.inflight.delete(key);
        this.tasks.delete(task);
      });
    this.queue = task;
    this.tasks.add(task);
    return buf;
  }

  /** Stops new requests and retries; running requests are aborted. Resolves when every task has settled. */
  async shutdown(timeoutMs = 5000): Promise<void> {
    this.shutdownCtl.abort();
    const all = Promise.all([...this.tasks]).then(() => {});
    await Promise.race([all, new Promise<void>((r) => setTimeout(r, timeoutMs).unref())]);
  }

  private reserve(chars: number, buf: AudioBuffer): boolean {
    const budget = this.o.dailyBudget();
    if (budget > 0 && this.o.usage().chars_today + this.reserved + chars > budget) {
      buf.fail(new ProviderError("budget", `daily character budget of ${budget} reached`));
      return false;
    }
    this.reserved += chars;
    return true;
  }

  private async run(
    provider: TtsProvider,
    req: Omit<SynthRequest, "signal">,
    piece: PieceRequest,
    buf: AudioBuffer,
    chars: number,
  ) {
    const delays = this.o.retryDelaysMs ?? [500, 1000, 2000, 4000];
    const signal = this.shutdownCtl.signal;
    let reservedHere = true;
    const settle = (...args: Parameters<Synthesizer["ledger"]>) => {
      if (reservedHere) {
        this.reserved -= chars;
        reservedHere = false;
      }
      this.ledger(...args);
    };
    try {
      for (let attempt = 0; ; attempt++) {
        if (signal.aborted) {
          buf.fail(new ProviderError("error", "daemon shutting down"));
          return;
        }
        const t0 = performance.now();
        const stream = provider.synthesize({ ...req, signal });
        try {
          for await (const chunk of stream) buf.append(chunk.pcm, chunk.alignment);
          const meta = await stream.meta.catch(() => null);
          settle(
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
          const status = signal.aborted ? "aborted" : err.beforeAccept ? "rejected" : "failed";
          // A rejected attempt was not billed; the reservation stays for the retry.
          if (status === "rejected" && attempt < delays.length)
            this.ledger(piece, chars, null, null, status, null, t0);
          else
            settle(
              piece,
              chars,
              meta?.credits ?? null,
              meta?.requestId ?? null,
              status,
              meta?.ttfbMs ?? null,
              t0,
            );
          const clientError =
            err.status !== null && err.status >= 400 && err.status < 500 && err.status !== 429;
          const retryable =
            !clientError && (err.kind === "limit" || err.kind === "error") && buf.frames === 0;
          if (retryable && attempt < delays.length && !signal.aborted) {
            this.o.log.info("synthesis retry", {
              item: piece.itemId,
              segment: piece.segment,
              kind: err.kind,
              attempt: attempt + 1,
            });
            if (!reservedHere && !this.reserve(chars, buf)) return;
            reservedHere = true;
            await abortableDelay(delays[attempt] ?? 0, signal);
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
    } finally {
      if (reservedHere) this.reserved -= chars;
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
      const entry: LedgerEntry = {
        ts: new Date().toISOString(),
        item_id: piece.itemId,
        segment: piece.segment,
        chars,
        credits,
        request_id: requestId,
        status,
        ttfb_ms: ttfb === null ? null : Math.round(ttfb),
        total_ms: Math.round(performance.now() - t0),
      };
      appendLedger(this.o.usagePath, entry);
      this.o.onUsage?.(entry);
    } catch (e) {
      this.o.log.warn("usage ledger write failed", { error: String(e) });
    }
  }
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}
