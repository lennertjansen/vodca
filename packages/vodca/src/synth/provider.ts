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
  cost: number | null;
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

export type ProviderErrorKind = "auth" | "limit" | "error";

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly status: number | null;
  constructor(kind: ProviderErrorKind, message: string, status: number | null = null) {
    super(message);
    this.name = "ProviderError";
    this.kind = kind;
    this.status = status;
  }
}

export const SAMPLE_RATE = 24000;
