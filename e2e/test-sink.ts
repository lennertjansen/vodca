import { type Client, connect } from "vodca-client";

export interface TestSink {
  client: Client;
  streams: Map<
    string,
    {
      sampleRate: number;
      frames: number;
      pcm: Buffer[];
      ended: boolean;
      closed: boolean;
      maxChunkBytes: number;
    }
  >;
  calls: string[];
  /** Pretend the clock advanced: report a position and, if ended and drained, the ended state. */
  advance(streamId: string, frames: number): void;
  /** Delay every acknowledgement, like a busy helper. */
  setDelay?: (ms: number) => void;
  close(): void;
}

/** A sink living in the test process, behaving like the helper over the socket. */
export async function connectTestSink(socket: string): Promise<TestSink> {
  const client = await connect(socket, { client: "helper", version: "test" });
  const streams: TestSink["streams"] = new Map();
  const calls: string[] = [];
  const positions = new Map<string, number>();
  const retime = new Set<string>();
  let delay = 0;
  client.link.on("request", (id: number | string, method: string, params: unknown) => {
    const p = params as Record<string, unknown>;
    const sid = String(p["stream_id"]);
    calls.push(method);
    switch (method) {
      case "sink.open":
        streams.set(sid, {
          sampleRate: Number(p["sample_rate"]),
          frames: 0,
          pcm: [],
          ended: false,
          closed: false,
          maxChunkBytes: 0,
        });
        positions.set(sid, 0);
        retime.add(sid);
        break;
      case "sink.enqueue": {
        const s = streams.get(sid);
        if (s) {
          const buf = Buffer.from(String(p["pcm_b64"]), "base64");
          const frame = Number(p["frame"]);
          if (retime.has(sid)) {
            // Like the helper: the first chunk after open or flush sets the clock.
            retime.delete(sid);
            positions.set(sid, frame);
            client.notify("sink.state", { stream_id: sid, state: "playing" });
          }
          s.pcm.push(buf);
          s.maxChunkBytes = Math.max(s.maxChunkBytes, buf.length);
          s.frames = Math.max(s.frames, frame + buf.length / 2);
        }
        break;
      }
      case "sink.end": {
        const s = streams.get(sid);
        if (s) s.ended = true;
        break;
      }
      case "sink.pause":
        client.notify("sink.state", { stream_id: sid, state: "paused", reason: "user" });
        break;
      case "sink.resume":
        client.notify("sink.state", { stream_id: sid, state: "playing" });
        break;
      case "sink.flush": {
        const s = streams.get(sid);
        if (s) {
          s.pcm = [];
          s.ended = false;
        }
        retime.add(sid);
        break;
      }
      case "sink.close": {
        const s = streams.get(sid);
        if (s) s.closed = true;
        break;
      }
      default:
        break;
    }
    const reply =
      method === "sink.rate" ? { ok: true, frame: positions.get(sid) ?? 0 } : { ok: true };
    if (delay > 0) setTimeout(() => client.link.respond(id, reply), delay);
    else client.link.respond(id, reply);
  });
  await client.request("sink.register", { formats: ["pcm_s16le"], sample_rates: [24000] });
  return {
    client,
    streams,
    calls,
    advance(streamId, frames) {
      const s = streams.get(streamId);
      if (!s) return;
      const pos = Math.min(s.frames, (positions.get(streamId) ?? 0) + frames);
      positions.set(streamId, pos);
      client.notify("sink.position", { stream_id: streamId, frame: pos, rate: 1, at: Date.now() });
      if (s.ended && pos >= s.frames)
        client.notify("sink.state", { stream_id: streamId, state: "ended" });
    },
    setDelay: (ms) => {
      delay = ms;
    },
    close: () => client.close(),
  };
}
