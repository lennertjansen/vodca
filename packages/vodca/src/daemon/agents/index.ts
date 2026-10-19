import type { Envelope } from "vodca-client";
import { mapClaudeCode } from "./claude-code.ts";
import { mapCodex } from "./codex.ts";
import { mapCursor } from "./cursor.ts";
import { mapOpenCode } from "./opencode.ts";
import type { Mapped } from "./reply.ts";

export type { Mapped } from "./reply.ts";

const MAPPERS: Record<string, (env: Envelope) => Mapped> = {
  "claude-code": mapClaudeCode,
  codex: mapCodex,
  cursor: mapCursor,
  opencode: mapOpenCode,
};

export function mapEnvelope(env: Envelope): Mapped {
  const map = Object.hasOwn(MAPPERS, env.agent) ? MAPPERS[env.agent] : undefined;
  return map ? map(env) : { ok: false, reason: `unknown agent ${env.agent}` };
}
