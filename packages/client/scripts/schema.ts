// Regenerates protocol.schema.json from the zod schemas. Run: pnpm --filter vodca-client schema
import { writeFileSync } from "node:fs";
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
writeFileSync(
  new URL("../protocol.schema.json", import.meta.url),
  `${JSON.stringify(out, null, 2)}\n`,
);
console.log(`wrote ${Object.keys(defs).length} definitions`);
