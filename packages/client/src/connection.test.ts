import assert from "node:assert/strict";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { connect, JsonRpcLink } from "./connection.ts";

test("handshake and request round trip over a unix socket", async () => {
  const path = join(tmpdir(), `vodca-test-${process.pid}-${Date.now()}.sock`);
  const server = createServer((socket) => {
    const link = new JsonRpcLink(socket);
    link.on("request", (id: number, method: string, params: unknown) => {
      if (method === "hello") {
        link.respond(id, { daemon_version: "t", build: "t", protocol: 1, state: null });
      } else if (method === "echo") {
        link.respond(id, params);
      } else {
        link.fail(id, { code: -32601, message: "method not found" });
      }
    });
  });
  await new Promise<void>((r) => server.listen(path, r));
  try {
    const client = await connect(path, { client: "test", version: "0" });
    assert.equal(client.hello.protocol, 1);
    assert.deepEqual(await client.request("echo", { a: 1 }), { a: 1 });
    await assert.rejects(client.request("nope"), /method not found/);
    client.close();
  } finally {
    server.close();
  }
});

test("partial lines are buffered until newline", async () => {
  const path = join(tmpdir(), `vodca-test2-${process.pid}-${Date.now()}.sock`);
  let got: unknown;
  const server = createServer((socket) => {
    const link = new JsonRpcLink(socket);
    link.on("notification", (_m: string, params: unknown) => {
      got = params;
    });
  });
  await new Promise<void>((r) => server.listen(path, r));
  const { connect: netConnect } = await import("node:net");
  const s = netConnect(path);
  await new Promise<void>((r) => s.once("connect", r));
  const line = JSON.stringify({ jsonrpc: "2.0", method: "n", params: { x: 2 } });
  s.write(line.slice(0, 10));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(got, undefined);
  s.write(`${line.slice(10)}\n`);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(got, { x: 2 });
  s.end();
  server.close();
});

async function rawServer(onSocket: (s: import("node:net").Socket) => void) {
  const { createServer } = await import("node:net");
  const path = join(
    tmpdir(),
    `vodca-raw-${process.pid}-${Math.random().toString(36).slice(2)}.sock`,
  );
  const server = createServer(onSocket);
  await new Promise<void>((r) => server.listen(path, r));
  return { path, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test("an oversized response rejects the pending request instead of crashing", async () => {
  const srv = await rawServer((socket) => {
    const link = new JsonRpcLink(socket);
    link.on("request", (id: number, method: string) => {
      if (method === "hello")
        link.respond(id, { daemon_version: "t", build: "t", protocol: 1, state: null });
      else socket.write(`{"jsonrpc":"2.0","id":${id},"result":"${"x".repeat(1_200_000)}"}\n`);
    });
  });
  try {
    const c = await connect(srv.path, { client: "test", version: "0" });
    await assert.rejects(c.request("big"), /too long|closed/);
  } finally {
    await srv.close();
  }
});

test("local close rejects pending requests immediately even if the peer stays open", async () => {
  const srv = await rawServer((socket) => {
    const link = new JsonRpcLink(socket);
    link.on("request", (id: number, method: string) => {
      if (method === "hello")
        link.respond(id, { daemon_version: "t", build: "t", protocol: 1, state: null });
    });
  });
  try {
    const c = await connect(srv.path, { client: "test", version: "0" });
    const pending = c.request("never-answered");
    c.close();
    const t = performance.now();
    await assert.rejects(pending, /closed/);
    assert.ok(performance.now() - t < 100);
  } finally {
    await srv.close();
  }
});

test("line cap counts UTF-8 bytes, not UTF-16 code units", async () => {
  let closed = false;
  const srv = await rawServer((socket) => {
    const link = new JsonRpcLink(socket);
    link.on("close", () => {
      closed = true;
    });
  });
  try {
    const { connect: netConnect } = await import("node:net");
    const s = netConnect(srv.path);
    await new Promise<void>((r) => s.once("connect", () => r()));
    s.on("error", () => {});
    // 600,000 two-byte characters: 1.2 MB on the wire, 600 k UTF-16 units.
    s.write(
      `${JSON.stringify({ jsonrpc: "2.0", method: "n", params: { t: "é".repeat(600_000) } })}\n`,
    );
    const deadline = Date.now() + 2000;
    while (!closed && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    assert.equal(closed, true);
    s.destroy();
  } finally {
    await srv.close();
  }
});
