import { createServer, type Server } from "node:http";
import { SAMPLE_RATE } from "./provider.ts";

export type Fault =
  | "none"
  | "401"
  | "402"
  | "429"
  | "quota"
  | "500"
  | "stall"
  | "truncate"
  | "garbage"
  | "bigchunk";

export interface StubOptions {
  secondsPerChar?: number;
  /** Fault for the next request only. Reset to none after use. */
  nextFault?: Fault;
}

export interface Stub {
  url: string;
  requests: {
    text: string;
    model: string;
    voice: string;
    previousText: string | undefined;
    nextText: string | undefined;
  }[];
  setFault(f: Fault): void;
  close(): Promise<void>;
}

/** Mimics /v1/text-to-speech/{voice}/stream/with-timestamps with NDJSON output. For E2E tests. */
export async function startStub(opts: StubOptions = {}): Promise<Stub> {
  const requests: Stub["requests"] = [];
  let fault: Fault = opts.nextFault ?? "none";
  const secondsPerChar = opts.secondsPerChar ?? 0.02;
  const server: Server = createServer((req, res) => {
    const m = /^\/v1\/text-to-speech\/([^/]+)\/stream\/with-timestamps/.exec(req.url ?? "");
    if (!m || req.method !== "POST") {
      res.writeHead(404).end();
      return;
    }
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      const j = JSON.parse(body) as {
        text: string;
        model_id: string;
        previous_text?: string;
        next_text?: string;
      };
      requests.push({
        text: j.text,
        model: j.model_id,
        voice: decodeURIComponent(m[1] ?? ""),
        previousText: j.previous_text,
        nextText: j.next_text,
      });
      const f = fault;
      fault = "none";
      if (f === "401" || f === "402" || f === "429" || f === "500") {
        res
          .writeHead(Number(f), { "content-type": "application/json" })
          .end(JSON.stringify({ detail: { status: `fault_${f}` } }));
        return;
      }
      if (f === "quota") {
        res.writeHead(429, { "content-type": "application/json" }).end(
          JSON.stringify({
            detail: { status: "quota_exceeded", message: "This request exceeds your quota" },
          }),
        );
        return;
      }
      const chars = [...j.text];
      res.writeHead(200, {
        "content-type": "application/x-ndjson",
        "request-id": `stub-${requests.length}`,
        "character-cost": String(chars.length),
      });
      if (f === "garbage") {
        res.end("this is not json\n");
        return;
      }
      const totalFrames = Math.max(1, Math.round(chars.length * secondsPerChar * SAMPLE_RATE));
      // bigchunk: one huge NDJSON line, about 450,000 frames, to prove the daemon rechunks.
      const chunkFrames = f === "bigchunk" ? 450_000 : SAMPLE_RATE / 10;
      let frame = 0;
      let charIdx = 0;
      let lines = 0;
      const tick = () => {
        if (frame >= totalFrames) {
          res.end();
          return;
        }
        lines++;
        if (f === "truncate" && lines === 2) {
          res.destroy();
          return;
        }
        if (f === "stall" && lines === 2) {
          setTimeout(tick, 1500);
          return;
        }
        const n = Math.min(chunkFrames, totalFrames - frame);
        const pcm = Buffer.alloc(n * 2);
        for (let i = 0; i < n; i++)
          pcm.writeInt16LE(
            Math.round(Math.sin((2 * Math.PI * 440 * (frame + i)) / SAMPLE_RATE) * 8000),
            i * 2,
          );
        const endS = (frame + n) / SAMPLE_RATE;
        const characters: string[] = [];
        const starts: number[] = [];
        const ends: number[] = [];
        while (charIdx < chars.length && charIdx * secondsPerChar < endS) {
          characters.push(chars[charIdx] ?? "");
          starts.push(charIdx * secondsPerChar);
          ends.push((charIdx + 1) * secondsPerChar);
          charIdx++;
        }
        frame += n;
        res.write(
          `${JSON.stringify({
            audio_base64: pcm.toString("base64"),
            alignment: characters.length
              ? {
                  characters,
                  character_start_times_seconds: starts,
                  character_end_times_seconds: ends,
                }
              : null,
            normalized_alignment: null,
          })}\n`,
        );
        setTimeout(tick, 5);
      };
      tick();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    setFault: (f) => {
      fault = f;
    },
    close: () => new Promise((r) => server.close(() => r())),
  };
}
