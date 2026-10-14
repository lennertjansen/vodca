export interface Alignment {
  chars: string[];
  startMs: number[];
  endMs: number[];
}

export interface SynthRequest {
  text: string;
  voice: string;
  model: string;
  format: "pcm_24000";
  previousText?: string;
  nextText?: string;
  signal: AbortSignal;
}

export interface SynthChunk {
  pcm: Uint8Array;
  alignment?: Alignment;
}

export interface SynthMeta {
  requestId: string | null;
  /** `character-cost` header: provider credits. */
  credits: number | null;
  ttfbMs: number;
}

export interface SynthStream extends AsyncIterable<SynthChunk> {
  readonly meta: Promise<SynthMeta>;
}

export interface TtsProvider {
  readonly id: string;
  readonly capabilities: { alignment: boolean; stitching: boolean };
  synthesize(req: SynthRequest): SynthStream;
}

/**
 * Spec 05 error classes. auth and quota never retry automatically; limit and error retry with backoff
 * while none of the segment's audio has reached the sink. `beforeAccept` is true when the provider
 * rejected the request outright (nothing billed).
 */
export type ProviderErrorKind = "auth" | "quota" | "limit" | "error" | "budget";

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  /** True when the provider never accepted the request, so it was not billed. */
  readonly beforeAccept: boolean;
  readonly status: number | null;
  constructor(
    kind: ProviderErrorKind,
    message: string,
    status: number | null = null,
    beforeAccept = false,
  ) {
    super(message);
    this.name = "ProviderError";
    this.kind = kind;
    this.beforeAccept = beforeAccept;
    this.status = status;
  }
}

export const SAMPLE_RATE = 24000;
