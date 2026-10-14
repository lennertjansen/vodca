export type SinkState = "buffering" | "playing" | "paused" | "ended";
export type PausedReason = "user" | "device" | "sleep" | "underrun";

export interface SinkPosition {
  streamId: string;
  frame: number;
  rate: number;
  at: number;
}

export interface SinkStateEvent {
  streamId: string;
  state: SinkState;
  reason?: PausedReason;
  /** Stream frame the state applies at, when the sink knows it (pauses). */
  frame?: number;
}

/** Spec 06: a dumb audio sink. Frames are source frames at the stream's sample rate.
 * Events: "position" (SinkPosition), "state" (SinkStateEvent), "gone" (connection lost). */
export interface Sink {
  readonly client: string;
  open(streamId: string, sampleRate: number): Promise<void>;
  enqueue(streamId: string, frame: number, pcm: Uint8Array): Promise<void>;
  end(streamId: string): Promise<void>;
  flush(streamId: string): Promise<void>;
  pause(streamId: string): Promise<void>;
  resume(streamId: string): Promise<void>;
  /** Changes speed and drops queued audio; resolves to the exact stream frame it froze at, if known. */
  rate(streamId: string, value: number): Promise<number | null>;
  close(streamId: string): Promise<void>;
  // biome-ignore lint/suspicious/noExplicitAny: EventEmitter listener signature
  on(event: string, listener: (...args: any[]) => void): this;
  // biome-ignore lint/suspicious/noExplicitAny: EventEmitter listener signature
  off(event: string, listener: (...args: any[]) => void): this;
}
