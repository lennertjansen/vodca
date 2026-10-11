import { connect as netConnect } from "node:net";
import { join } from "node:path";
import { ulid } from "ulid";
import { type Envelope, PROTOCOL_VERSION } from "vodca-client";
import { writeAtomic } from "../platform/fs.ts";
import { hostFromEnv } from "../platform/host.ts";
import type { Paths } from "../platform/paths.ts";
import { VERSION } from "../version.ts";

export const MAX_STDIN_BYTES = 4 * 1024 * 1024;

/** Spec 02. Never throws past the caller, never writes stdout. */
export async function runHook(
  agent: string,
  argv: string[],
  paths: Paths,
  stdin: NodeJS.ReadableStream,
): Promise<void> {
  const raw = await readAll(stdin, MAX_STDIN_BYTES);
  const envelope: Envelope = {
    v: 1,
    agent,
    received_at: new Date().toISOString(),
    cwd: process.cwd(),
    host: hostFromEnv(),
    argv,
  };
  const parsed = tryJson(raw);
  if (parsed.ok) envelope.payload = parsed.value;
  else if (raw.length > 0) envelope.payload_raw = raw;
  writeAtomic(join(paths.spool, `${ulid()}.json`), JSON.stringify(envelope));
  await nudge(paths.socket, 100);
}

export function readAll(stream: NodeJS.ReadableStream, cap: number): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const finish = () => resolve(Buffer.concat(chunks).toString("utf8"));
    stream.on("data", (c: Buffer | string) => {
      const b = typeof c === "string" ? Buffer.from(c) : c;
      if (size + b.length > cap) {
        chunks.push(b.subarray(0, cap - size));
        size = cap;
        finish();
        return;
      }
      chunks.push(b);
      size += b.length;
    });
    stream.on("end", finish);
    stream.on("error", finish);
    stream.on("close", finish);
  });
}

function tryJson(raw: string): { ok: true; value: unknown } | { ok: false } {
  if (raw.trim() === "") return { ok: false };
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
}

/** Fire and forget: hello + spool.poll, bounded by timeoutMs. The daemon drains anyway on its own. */
function nudge(socketPath: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    const socket = netConnect(socketPath);
    const timer = setTimeout(() => {
      socket.destroy();
      done();
    }, timeoutMs);
    socket.once("error", () => {
      socket.destroy();
      done();
    });
    socket.once("connect", () => {
      const hello = {
        jsonrpc: "2.0",
        id: 1,
        method: "hello",
        params: { client: "hook", version: VERSION, protocol: PROTOCOL_VERSION },
      };
      const poll = { jsonrpc: "2.0", method: "spool.poll" };
      socket.end(`${JSON.stringify(hello)}\n${JSON.stringify(poll)}\n`, () => done());
    });
  });
}
