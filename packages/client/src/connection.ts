import { EventEmitter } from "node:events";
import { connect as netConnect, type Socket } from "node:net";
import {
  type HelloResult,
  type Notification,
  PROTOCOL_VERSION,
  type RpcError,
} from "./protocol.ts";

export const MAX_LINE_BYTES = 1024 * 1024;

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

/** Newline-delimited JSON-RPC 2.0 over a socket. Used by every client and by the daemon per connection. */
export class JsonRpcLink extends EventEmitter {
  private buffer = "";
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private closed = false;
  readonly socket: Socket;

  constructor(socket: Socket) {
    super();
    this.socket = socket;
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => this.onData(chunk));
    socket.on("close", () => this.onClose());
    socket.on("error", (e) => this.emit("error", e));
  }

  request(method: string, params?: unknown): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new Error("connection closed"));
      this.pending.set(id, { resolve, reject });
      this.write({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params?: unknown): void {
    this.write({ jsonrpc: "2.0", method, params });
  }

  respond(id: number | string, result: unknown): void {
    this.write({ jsonrpc: "2.0", id, result });
  }

  fail(id: number | string | null, error: RpcError): void {
    this.write({ jsonrpc: "2.0", id, error });
  }

  close(): void {
    this.closed = true;
    this.socket.end();
  }

  private write(msg: unknown): void {
    if (this.closed) return;
    this.socket.write(`${JSON.stringify(msg)}\n`);
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    if (this.buffer.length > MAX_LINE_BYTES) {
      this.emit("error", new Error("line too long"));
      this.close();
      return;
    }
    let nl = this.buffer.indexOf("\n");
    while (nl >= 0) {
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (line) this.onLine(line);
      nl = this.buffer.indexOf("\n");
    }
  }

  private onLine(line: string): void {
    let msg: Partial<{
      id: number | string | null;
      method: string;
      params: unknown;
      result: unknown;
      error: RpcError;
    }>;
    try {
      msg = JSON.parse(line);
    } catch {
      this.fail(null, { code: -32700, message: "parse error" });
      return;
    }
    if (typeof msg !== "object" || msg === null) return;
    if ("method" in msg && typeof msg.method === "string") {
      if ("id" in msg && msg.id !== undefined && msg.id !== null) {
        this.emit("request", msg.id, msg.method, msg.params);
      } else {
        this.emit("notification", msg.method, msg.params);
      }
      return;
    }
    if ("id" in msg && typeof msg.id === "number") {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new RpcFailure(msg.error));
      else p.resolve(msg.result);
    }
  }

  private onClose(): void {
    this.closed = true;
    for (const p of this.pending.values()) p.reject(new Error("connection closed"));
    this.pending.clear();
    this.emit("close");
  }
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
        socket.destroy();
        reject(e as Error);
      }
    });
  });
}
