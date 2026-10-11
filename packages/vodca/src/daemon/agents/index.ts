import type { Envelope } from "vodca-client";
import { type Mapped, mapClaudeCode } from "./claude-code.ts";

const mappers: Record<string, (env: Envelope) => Mapped> = {
  "claude-code": mapClaudeCode,
};

export function mapEnvelope(env: Envelope): Mapped {
  const m = mappers[env.agent];
  if (!m) return { ok: false, reason: `unknown agent ${env.agent}` };
  return m(env);
}
