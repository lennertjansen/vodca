import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { sinkMethods, sinkNotifications } from "./methods.ts";
import { MessageSchema } from "./protocol.ts";

const dir = join(import.meta.dirname, "..", "..", "..", "fixtures", "protocol");
const schemaFor = (method: string) =>
  (sinkMethods as Record<string, { safeParse: (v: unknown) => { success: boolean } }>)[method] ??
  (sinkNotifications as Record<string, { safeParse: (v: unknown) => { success: boolean } }>)[
    method
  ];

for (const name of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
  test(`wire fixture ${name} is valid`, () => {
    const msg = JSON.parse(readFileSync(join(dir, name), "utf8"));
    assert.ok(MessageSchema.safeParse(msg).success);
    const schema = schemaFor(msg.method);
    assert.ok(schema, `no schema for ${msg.method}`);
    assert.equal(schema.safeParse(msg.params).success, true);
  });
}

for (const name of readdirSync(join(dir, "invalid"))) {
  test(`wire fixture invalid/${name} is rejected`, () => {
    const msg = JSON.parse(readFileSync(join(dir, "invalid", name), "utf8"));
    assert.equal(schemaFor(msg.method)?.safeParse(msg.params).success, false);
  });
}
