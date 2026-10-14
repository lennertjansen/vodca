import { chmodSync, existsSync, statSync, unlinkSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { dirname } from "node:path";
import {
  ErrorCode,
  HelloParamsSchema,
  JsonRpcLink,
  methods,
  PROTOCOL_VERSION,
  type RpcError,
  type State,
  sinkNotifications,
} from "vodca-client";
import type { z } from "zod";
import { ensureDir } from "../platform/fs.ts";
import type { Logger } from "../platform/log.ts";

/** Spec 03: params are checked against the method's schema before any handler sees them. */
function validParams(method: string, params: unknown): unknown {
  const schema =
    (methods as Record<string, { params: z.ZodType } | undefined>)[method]?.params ??
    (sinkNotifications as Record<string, z.ZodType | undefined>)[method];
  if (!schema) return params;
  const r = schema.safeParse(params);
  if (!r.success) {
    const issue = r.error.issues[0];
    throw new RpcFault(
      ErrorCode.invalidParams,
      `invalid params for ${method}: ${issue ? `${issue.path.join(".") || "params"} ${issue.message}` : "invalid"}`,
    );
  }
  return r.data;
}

export class RpcFault extends Error {
  readonly code: number;
  readonly data: unknown;
  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
  toRpcError(): RpcError {
    return { code: this.code, message: this.message, data: this.data };
  }
}

export interface Connection {
  readonly id: number;
  readonly link: JsonRpcLink;
  client: string | null;
  subscribed: boolean;
}

export type Handler = (params: unknown, conn: Connection) => unknown | Promise<unknown>;

export interface ServerOptions {
  socketPath: string;
  version: string;
  build: string;
  log: Logger;
  getState: () => State;
}

/** Unix socket JSON-RPC server with handshake and subscriber fan-out. */
export class RpcServer {
  private readonly o: ServerOptions;
  private readonly handlers = new Map<string, Handler>();
  private readonly conns = new Set<Connection>();
  private server: Server | null = null;
  private socketIno: number | null = null;
  private nextConnId = 1;

  constructor(opts: ServerOptions) {
    this.o = opts;
  }

  on(method: string, handler: Handler): void {
    this.handlers.set(method, handler);
  }

  /** Caller must hold the daemon lock: any socket file already there is stale. */
  async listen(): Promise<void> {
    ensureDir(dirname(this.o.socketPath));
    if (existsSync(this.o.socketPath)) unlinkSync(this.o.socketPath);
    this.server = createServer((socket) => this.accept(socket));
    await new Promise<void>((resolve, reject) => {
      this.server?.once("error", reject);
      this.server?.listen(this.o.socketPath, () => resolve());
    });
    chmodSync(this.o.socketPath, 0o600);
    this.socketIno = statSync(this.o.socketPath).ino;
    this.o.log.info("listening", { socket: this.o.socketPath });
  }

  /** Stops accepting, closes every connection within the link's grace period, removes only our own socket file. */
  async close(): Promise<void> {
    const closing = new Promise<void>((resolve) => {
      if (!this.server) return resolve();
      this.server.close(() => resolve());
    });
    for (const c of this.conns) c.link.close();
    await closing;
    try {
      if (this.socketIno !== null && statSync(this.o.socketPath).ino === this.socketIno)
        unlinkSync(this.o.socketPath);
    } catch {}
  }

  /** Push a notification to every subscribed connection. */
  broadcast(method: string, params: unknown): void {
    for (const c of this.conns) if (c.subscribed) c.link.notify(method, params);
  }

  private accept(socket: Socket): void {
    const conn: Connection = {
      id: this.nextConnId++,
      link: new JsonRpcLink(socket),
      client: null,
      subscribed: false,
    };
    this.conns.add(conn);
    conn.link.on("error", (e: Error) =>
      this.o.log.debug("connection error", { conn: conn.id, error: e.message }),
    );
    conn.link.on("close", () => {
      this.conns.delete(conn);
      this.o.log.debug("connection closed", { conn: conn.id, client: conn.client });
    });
    conn.link.on("request", (id: number | string, method: string, params: unknown) => {
      void this.dispatch(conn, id, method, params);
    });
    conn.link.on("notification", (method: string, params: unknown) => {
      void this.dispatch(conn, null, method, params);
    });
  }

  private async dispatch(
    conn: Connection,
    id: number | string | null,
    method: string,
    params: unknown,
  ): Promise<void> {
    try {
      let result: unknown;
      if (method === "hello") {
        result = this.hello(conn, params);
      } else if (conn.client === null) {
        throw new RpcFault(ErrorCode.invalidRequest, "hello first");
      } else {
        const h = this.handlers.get(method);
        if (!h) throw new RpcFault(ErrorCode.methodNotFound, `method not found: ${method}`);
        result = await h(validParams(method, params), conn);
      }
      if (id !== null) conn.link.respond(id, result ?? null);
    } catch (e) {
      const err =
        e instanceof RpcFault ? e.toRpcError() : { code: ErrorCode.internal, message: String(e) };
      if (!(e instanceof RpcFault))
        this.o.log.error("handler failed", { method, error: String(e) });
      if (id !== null) conn.link.fail(id, err);
    }
  }

  private hello(conn: Connection, params: unknown) {
    const p = HelloParamsSchema.safeParse(params);
    if (!p.success) throw new RpcFault(ErrorCode.invalidParams, "invalid hello");
    if (p.data.protocol !== PROTOCOL_VERSION) {
      setTimeout(() => conn.link.close(), 10);
      throw new RpcFault(
        ErrorCode.protocolMismatch,
        `protocol ${p.data.protocol} unsupported, daemon speaks ${PROTOCOL_VERSION}`,
      );
    }
    conn.client = p.data.client;
    this.o.log.debug("hello", { conn: conn.id, client: p.data.client, version: p.data.version });
    return {
      daemon_version: this.o.version,
      build: this.o.build,
      protocol: PROTOCOL_VERSION,
      state: this.o.getState(),
    };
  }
}
