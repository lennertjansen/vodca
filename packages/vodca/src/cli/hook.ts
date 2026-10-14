import { join } from "node:path";
import { ulid } from "ulid";
import type { Envelope } from "vodca-client";
import { writeAtomic } from "../platform/fs.ts";
import { hostFromEnv } from "../platform/host.ts";
import type { Paths } from "../platform/paths.ts";

export const MAX_STDIN_BYTES = 4 * 1024 * 1024;

/**
 * Spec 02. Read stdin, write one envelope to the spool, return. No socket I/O: the daemon picks
 * the file up through its directory watcher, so a slow or stalled daemon can never hold up the agent.
 */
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
}

/**
 * Collects up to `cap` bytes and resolves once. Anything past the cap is read and dropped without
 * buffering, so the writer never blocks on a full pipe.
 */
export function readAll(stream: NodeJS.ReadableStream, cap: number): Promise<string> {
  return new Promise((resolve) => {
    let chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      stream.removeListener("data", collect);
      stream.on("data", discard);
      const out = Buffer.concat(chunks, size).toString("utf8");
      chunks = [];
      resolve(out);
    };
    const discard = () => {};
    const collect = (c: Buffer | string) => {
      const b = typeof c === "string" ? Buffer.from(c) : c;
      const room = cap - size;
      chunks.push(b.length > room ? b.subarray(0, room) : b);
      size += Math.min(b.length, room);
      if (size >= cap) finish();
    };
    stream.on("data", collect);
    stream.once("end", finish);
    stream.once("error", finish);
    stream.once("close", finish);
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
