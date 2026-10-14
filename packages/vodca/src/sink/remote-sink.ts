import { EventEmitter } from "node:events";
import type { JsonRpcLink } from "vodca-client";
import type { Sink } from "./sink.ts";

/** A sink living in another process (the helper), driven over its JSON-RPC connection. */
export class RemoteSink extends EventEmitter implements Sink {
  readonly client: string;
  private readonly link: JsonRpcLink;

  constructor(client: string, link: JsonRpcLink) {
    super();
    this.client = client;
    this.link = link;
    link.once("close", () => this.emit("gone"));
  }

  /** Called by the server for notifications arriving from the helper. */
  handle(method: string, params: unknown): boolean {
    const p = params as Record<string, unknown> | undefined;
    if (!p || typeof p !== "object") return false;
    if (method === "sink.position") {
      this.emit("position", {
        streamId: p["stream_id"],
        frame: p["frame"],
        rate: p["rate"],
        at: p["at"],
      });
      return true;
    }
    if (method === "sink.state") {
      this.emit("state", {
        streamId: p["stream_id"],
        state: p["state"],
        reason: p["reason"],
        ...(typeof p["frame"] === "number" ? { frame: p["frame"] } : {}),
      });
      return true;
    }
    return false;
  }

  open(streamId: string, sampleRate: number) {
    return this.call("sink.open", { stream_id: streamId, sample_rate: sampleRate, channels: 1 });
  }
  enqueue(streamId: string, frame: number, pcm: Uint8Array) {
    return this.call("sink.enqueue", {
      stream_id: streamId,
      frame,
      pcm_b64: Buffer.from(pcm).toString("base64"),
    });
  }
  end(streamId: string) {
    return this.call("sink.end", { stream_id: streamId });
  }
  flush(streamId: string) {
    return this.call("sink.flush", { stream_id: streamId });
  }
  pause(streamId: string) {
    return this.call("sink.pause", { stream_id: streamId });
  }
  resume(streamId: string) {
    return this.call("sink.resume", { stream_id: streamId });
  }
  async rate(streamId: string, value: number): Promise<number | null> {
    const r = (await this.link.request("sink.rate", { stream_id: streamId, value })) as {
      frame?: unknown;
    } | null;
    return typeof r?.frame === "number" ? r.frame : null;
  }

  close(streamId: string) {
    return this.call("sink.close", { stream_id: streamId });
  }

  private async call(method: string, params: unknown): Promise<void> {
    await this.link.request(method, params);
  }
}
