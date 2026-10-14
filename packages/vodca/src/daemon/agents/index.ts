import type { Envelope } from "vodca-client";
import { type Mapped, mapClaudeCode } from "./claude-code.ts";

export function mapEnvelope(env: Envelope): Mapped {
  if (env.agent === "claude-code") return mapClaudeCode(env);
  return { ok: false, reason: `unknown agent ${env.agent}` };
}
