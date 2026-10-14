import { EventEmitter } from "node:events";
import { connect as netConnect, type Socket } from "node:net";
import {
  ErrorCode,
  type HelloResult,
  type Notification,
  NotificationSchema,
  PROTOCOL_VERSION,
  RequestSchema,
  ResponseSchema,
  type RpcError,
} from "./protocol.ts";

/** Spec 03: max bytes per line, UTF-8, excluding the newline. */
export const MAX_LINE_BYTES = 1024 * 1024;
/** How long a graceful close may wait for buffered writes before the socket is destroyed. */
export const CLOSE_GRACE_MS = 200;

export class RpcFailure extends Error {
  readonly code: number;
  readonly data: unknown;
  constructor(err: RpcError) {
    super(err.message);
    this.name = "RpcFailure";
    this.code = err.code;
    this.data = err.data;
  }
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

/**
 * Newline-delimited JSON-RPC 2.0 over a socket. Used by every client and by the daemon per connection.
 * Events: "request" (id, method, params), "notification" (method, params), "close", "error" (only if listened to).
 */
export class JsonRpcLink extends EventEmitter {
  private chunks: Buffer[] = [];
  private buffered = 0;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private closed = false;
  readonly socket: Socket;

  constructor(socket: Socket) {
    super();
    this.socket = socket;
    socket.on("data", (chunk: Buffer) => this.onData(chunk));
    socket.on("close", () => this.shutdown(new Error("connection closed")));
    socket.on("error", (e) => this.fatal(e));
  }

  get isClosed(): boolean {
    return this.closed;
  }

  request(method: string, params?: unknown): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error("connection closed"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const line = encode({ jsonrpc: "2.0", id, method, params });
      if (line === null)
        return reject(
          new RpcFailure({
            code: ErrorCode.invalidParams,
            message: "request exceeds the 1 MiB line limit",
          }),
        );
      this.pending.set(id, { resolve, reject });
      this.socket.write(line);
    });
  }

  notify(method: string, params?: unknown): void {
    this.send({ jsonrpc: "2.0", method, params });
  }

  respond(id: number | string, result: unknown): void {
    if (!this.send({ jsonrpc: "2.0", id, result })) {
      this.fail(id, { code: ErrorCode.internal, message: "response exceeds the 1 MiB line limit" });
    }
  }

  fail(id: number | string | null, error: RpcError): void {
    this.send({ jsonrpc: "2.0", id, error });
  }

  /** Graceful: flush what is buffered, then destroy within CLOSE_GRACE_MS. Pending requests reject now. */
  close(): void {
    if (this.closed) return;
    this.shutdown(new Error("connection closed"));
    this.socket.end();
    setTimeout(() => this.socket.destroy(), CLOSE_GRACE_MS).unref();
  }

  /** Immediate: drop the transport. */
  destroy(): void {
    this.shutdown(new Error("connection closed"));
    this.socket.destroy();
  }

  private send(msg: unknown): boolean {
    if (this.closed) return true;
    const line = encode(msg);
    if (line === null) return false;
    this.socket.write(line);
    return true;
  }

  private onData(chunk: Buffer): void {
    let start = 0;
    let nl = chunk.indexOf(0x0a, start);
    while (nl >= 0) {
      const part = chunk.subarray(start, nl);
      if (this.buffered + part.length > MAX_LINE_BYTES) {
        this.fatal(new Error("line too long"));
        return;
      }
      const line = this.buffered ? Buffer.concat([...this.chunks, part]) : part;
      this.chunks = [];
      this.buffered = 0;
      this.onLine(line.toString("utf8").trim());
      if (this.closed) return;
      start = nl + 1;
      nl = chunk.indexOf(0x0a, start);
    }
    const rest = chunk.subarray(start);
    if (rest.length === 0) return;
    if (this.buffered + rest.length > MAX_LINE_BYTES) {
      this.fatal(new Error("line too long"));
      return;
    }
    this.chunks.push(rest);
    this.buffered += rest.length;
  }

  private onLine(line: string): void {
    if (!line) return;
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      this.fail(null, { code: ErrorCode.parse, message: "parse error" });
      return;
    }
    if (typeof msg !== "object" || msg === null || Array.isArray(msg)) {
      this.fail(null, { code: ErrorCode.invalidRequest, message: "invalid request" });
      return;
    }
    const obj = msg as Record<string, unknown>;
    if ("method" in obj) {
      const hasId = "id" in obj && obj["id"] !== null && obj["id"] !== undefined;
      if (hasId) {
        const r = RequestSchema.safeParse(obj);
        if (!r.success) {
          const id =
            typeof obj["id"] === "number" || typeof obj["id"] === "string" ? obj["id"] : null;
          this.fail(id, { code: ErrorCode.invalidRequest, message: "invalid request" });
          return;
        }
        this.emit("request", r.data.id, r.data.method, r.data.params);
      } else {
        const n = NotificationSchema.safeParse(obj);
        if (n.success) this.emit("notification", n.data.method, n.data.params);
      }
      return;
    }
    const res = ResponseSchema.safeParse(obj);
    if (!res.success || typeof res.data.id !== "number") return;
    const p = this.pending.get(res.data.id);
    if (!p) return;
    this.pending.delete(res.data.id);
    if (res.data.error) p.reject(new RpcFailure(res.data.error));
    else p.resolve(res.data.result);
  }

  private fatal(e: Error): void {
    if (this.listenerCount("error") > 0) this.emit("error", e);
    this.shutdown(e);
    this.socket.destroy();
  }

  private shutdown(reason: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.chunks = [];
    this.buffered = 0;
    for (const p of this.pending.values()) p.reject(reason);
    this.pending.clear();
    this.emit("close");
  }
}

function encode(msg: unknown): string | null {
  const json = JSON.stringify(msg);
  if (Buffer.byteLength(json, "utf8") > MAX_LINE_BYTES) return null;
  return `${json}\n`;
}

export interface ClientOptions {
  client: string;
  version: string;
  timeoutMs?: number;
}

export interface Client {
  readonly link: JsonRpcLink;
  readonly hello: HelloResult;
  request<T = unknown>(method: string, params?: unknown): Promise<T>;
  notify(method: string, params?: unknown): void;
  onNotification(handler: (n: Notification) => void): void;
  close(): void;
}

/** Connect to the daemon socket and complete the handshake. */
export function connect(socketPath: string, opts: ClientOptions): Promise<Client> {
  return new Promise((resolve, reject) => {
    const socket = netConnect(socketPath);
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`connect timeout: ${socketPath}`));
    }, opts.timeoutMs ?? 2000);
    socket.once("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    socket.once("connect", async () => {
      const link = new JsonRpcLink(socket);
      try {
        const hello = (await link.request("hello", {
          client: opts.client,
          version: opts.version,
          protocol: PROTOCOL_VERSION,
        })) as HelloResult;
        clearTimeout(timer);
        resolve({
          link,
          hello,
          request: <T>(method: string, params?: unknown) =>
            link.request(method, params) as Promise<T>,
          notify: (method, params) => link.notify(method, params),
          onNotification: (handler) =>
            link.on("notification", (method: string, params: unknown) =>
              handler({ jsonrpc: "2.0", method, params }),
            ),
          close: () => link.close(),
        });
      } catch (e) {
        clearTimeout(timer);
        link.destroy();
        reject(e as Error);
      }
    });
  });
}
