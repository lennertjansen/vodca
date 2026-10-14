// Regenerates protocol.schema.json from the zod schemas. Run: pnpm --filter vodca-client schema
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { schemas } from "../src/protocol.ts";

const defs: Record<string, unknown> = {};
for (const [name, schema] of Object.entries(schemas)) {
  defs[name] = z.toJSONSchema(schema, { target: "draft-2020-12" });
}
const out = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://vodca.dev/protocol.schema.json",
  title: "vodca protocol v1",
  $defs: defs,
};
const text = `${JSON.stringify(out, null, 2)}\n`;
const target = new URL("../protocol.schema.json", import.meta.url);
if (process.argv.includes("--check")) {
  if (readFileSync(target, "utf8") !== text) {
    console.error("protocol.schema.json is stale: run pnpm --filter vodca-client schema");
    process.exit(1);
  }
  console.log("protocol.schema.json is current");
} else {
  writeFileSync(target, text);
  console.log(`wrote ${Object.keys(defs).length} definitions`);
}
