import {
  ProviderError,
  SAMPLE_RATE,
  type SynthChunk,
  type SynthMeta,
  type SynthRequest,
  type SynthStream,
  type TtsProvider,
} from "./provider.ts";

export interface FakeOptions {
  /** Seconds of audio per code point. Default 0.05 (20 chars/s). */
  secondsPerChar?: number;
  chunkMs?: number;
  /** Called per request; return a rejection to simulate failures. */
  onRequest?: (req: SynthRequest, index: number) => Error | undefined;
  /** Called per request; a number makes the stream break after that many chunks. */
  failAfterChunks?: (index: number) => number | undefined;
}

/** Deterministic provider for tests: a 440 Hz tone, alignment spaced evenly. */
export class FakeProvider implements TtsProvider {
  readonly id = "fake";
  readonly capabilities = { alignment: true, stitching: true };
  readonly requests: SynthRequest[] = [];
  private readonly o: FakeOptions;

  constructor(opts: FakeOptions = {}) {
    this.o = opts;
  }

  synthesize(req: SynthRequest): SynthStream {
    const index = this.requests.length;
    this.requests.push(req);
    const failure = this.o.onRequest?.(req, index);
    const breakAfter = this.o.failAfterChunks?.(index);
    const secondsPerChar = this.o.secondsPerChar ?? 0.05;
    const chunkMs = this.o.chunkMs ?? 100;
    const chars = [...req.text];
    const totalFrames = Math.max(1, Math.round(chars.length * secondsPerChar * SAMPLE_RATE));
    const meta = failure
      ? Promise.reject(failure)
      : Promise.resolve<SynthMeta>({
          requestId: `fake-${index}`,
          credits: chars.length,
          ttfbMs: 1,
        });
    meta.catch(() => {});

    async function* run(): AsyncGenerator<SynthChunk> {
      if (failure) throw failure;
      const framesPerChunk = Math.round((SAMPLE_RATE * chunkMs) / 1000);
      let frame = 0;
      let charIdx = 0;
      let sent = 0;
      while (frame < totalFrames) {
        if (breakAfter !== undefined && sent >= breakAfter)
          throw new ProviderError("error", "stream broke", 0);
        sent++;
        if (req.signal.aborted) throw new Error("aborted");
        const n = Math.min(framesPerChunk, totalFrames - frame);
        const pcm = new Uint8Array(n * 2);
        const view = new DataView(pcm.buffer);
        for (let i = 0; i < n; i++) {
          const t = (frame + i) / SAMPLE_RATE;
          view.setInt16(i * 2, Math.round(Math.sin(2 * Math.PI * 440 * t) * 8000), true);
        }
        const endMs = ((frame + n) / SAMPLE_RATE) * 1000;
        const alignment = { chars: [] as string[], startMs: [] as number[], endMs: [] as number[] };
        while (charIdx < chars.length && charIdx * secondsPerChar * 1000 < endMs) {
          alignment.chars.push(chars[charIdx] ?? "");
          alignment.startMs.push(Math.round(charIdx * secondsPerChar * 1000));
          alignment.endMs.push(Math.round((charIdx + 1) * secondsPerChar * 1000));
          charIdx++;
        }
        frame += n;
        yield alignment.chars.length ? { pcm, alignment } : { pcm };
        await new Promise((r) => setImmediate(r));
      }
    }
    return Object.assign(run(), { meta });
  }
}
