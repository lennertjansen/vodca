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
