import type { Envelope } from "vodca-client";
import { type Mapped, payloadOf, reply } from "./reply.ts";

/** Spec 02: what the vodca OpenCode 2 plugin sends when an execution succeeds. */
export function mapOpenCode(env: Envelope): Mapped {
  const p = payloadOf(env);
  if (typeof p === "string") return { ok: false, reason: p };
  if (p["hook_event_name"] !== "session.execution.succeeded")
    return { ok: false, reason: `hook_event_name ${String(p["hook_event_name"])}` };
  return reply(env, p["text"], {
    session: p["session_id"],
    prompt: p["message_id"],
    cwd: p["cwd"],
  });
}
