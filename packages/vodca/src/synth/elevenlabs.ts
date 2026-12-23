import {
  type Alignment,
  ProviderError,
  type ProviderErrorKind,
  type SynthChunk,
  type SynthMeta,
  type SynthRequest,
  type SynthStream,
  type TtsProvider,
} from "./provider.ts";

export interface ElevenLabsOptions {
  apiKey: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  firstByteTimeoutMs?: number;
  idleTimeoutMs?: number;
}

/** Spec 05: HTTP streaming with timestamps, NDJSON, plain fetch. */
export class ElevenLabsProvider implements TtsProvider {
  readonly id = "elevenlabs";
  readonly capabilities = { alignment: true, stitching: true };
  private readonly o: Required<ElevenLabsOptions>;

  constructor(opts: ElevenLabsOptions) {
    this.o = {
      apiKey: opts.apiKey,
      baseUrl: (opts.baseUrl ?? "https://api.elevenlabs.io").replace(/\/$/, ""),
      fetch: opts.fetch ?? globalThis.fetch,
      firstByteTimeoutMs: opts.firstByteTimeoutMs ?? 10_000,
      idleTimeoutMs: opts.idleTimeoutMs ?? 30_000,
    };
  }

  synthesize(req: SynthRequest): SynthStream {
    let resolveMeta: (m: SynthMeta) => void = () => {};
    let rejectMeta: (e: Error) => void = () => {};
    const meta = new Promise<SynthMeta>((res, rej) => {
      resolveMeta = res;
      rejectMeta = rej;
    });
    meta.catch(() => {});
    const o = this.o;

    async function* run(): AsyncGenerator<SynthChunk> {
      const t0 = performance.now();
      const url = `${o.baseUrl}/v1/text-to-speech/${encodeURIComponent(req.voice)}/stream/with-timestamps?output_format=${req.format}`;
      const body: Record<string, unknown> = { text: req.text, model_id: req.model };
      if (req.previousText) body["previous_text"] = req.previousText;
      if (req.nextText) body["next_text"] = req.nextText;
      const ctrl = new AbortController();
      const onAbort = () => ctrl.abort();
      if (req.signal.aborted) {
        const err = new ProviderError("error", "aborted");
        rejectMeta(err);
        throw err;
      }
      req.signal.addEventListener("abort", onAbort, { once: true });
      let timer = setTimeout(
        () => ctrl.abort(new Error("first byte timeout")),
        o.firstByteTimeoutMs,
      );
      let res: Response;
      try {
        try {
          res = await o.fetch(url, {
            method: "POST",
            headers: { "xi-api-key": o.apiKey, "content-type": "application/json" },
            body: JSON.stringify(body),
            signal: ctrl.signal,
          });
        } catch (e) {
          const err = req.signal.aborted
            ? new ProviderError("error", "aborted")
            : new ProviderError("error", `network: ${String(e)}`);
          rejectMeta(err);
          throw err;
        }
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          const err = new ProviderError(
            classify(res.status, text),
            `elevenlabs ${res.status}: ${text.slice(0, 200)}`,
            res.status,
            true,
          );
          rejectMeta(err);
          throw err;
        }
        resolveMeta({
          requestId: res.headers.get("request-id"),
          credits: numberOrNull(res.headers.get("character-cost")),
          ttfbMs: performance.now() - t0,
        });
        if (!res.body) throw new ProviderError("error", "empty body");
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          clearTimeout(timer);
          timer = setTimeout(() => ctrl.abort(new Error("idle timeout")), o.idleTimeoutMs);
          let read: Awaited<ReturnType<typeof reader.read>>;
          try {
            read = await reader.read();
          } catch (e) {
            throw new ProviderError(
              "error",
              req.signal.aborted ? "aborted" : `stream: ${String(e)}`,
            );
          }
          if (read.done) break;
          buffer += decoder.decode(read.value, { stream: true });
          let nl = buffer.indexOf("\n");
          while (nl >= 0) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            if (line) yield parseLine(line);
            nl = buffer.indexOf("\n");
          }
        }
        if (buffer.trim()) yield parseLine(buffer.trim());
      } finally {
        clearTimeout(timer);
        req.signal.removeEventListener("abort", onAbort);
      }
    }

    const iterable = run();
    return Object.assign(iterable, { meta });
  }
}

interface Line {
  audio_base64?: string;
  alignment?: {
    characters: string[];
    character_start_times_seconds: number[];
    character_end_times_seconds: number[];
  } | null;
}

function parseLine(line: string): SynthChunk {
  let j: Line;
  try {
    j = JSON.parse(line) as Line;
  } catch {
    throw new ProviderError("error", "malformed stream line");
  }
  const chunk: SynthChunk = {
    pcm: j.audio_base64 ? Buffer.from(j.audio_base64, "base64") : new Uint8Array(0),
  };
  if (j.alignment) {
    const a: Alignment = {
      chars: j.alignment.characters,
      startMs: j.alignment.character_start_times_seconds.map((s) => Math.round(s * 1000)),
      endMs: j.alignment.character_end_times_seconds.map((s) => Math.round(s * 1000)),
    };
    chunk.alignment = a;
  }
  return chunk;
}

function numberOrNull(v: string | null): number | null {
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** 401/402/403 and quota-shaped bodies are not worth retrying; 429s and 5xx are. */
export function classify(status: number, body: string): ProviderErrorKind {
  if (status === 401 || status === 402 || status === 403) return "auth";
  const detail = body.toLowerCase();
  if (/insufficient_credits|quota_exceeded|quota|credits/.test(detail)) return "quota";
  if (status === 429) return "limit";
  return "error";
}
