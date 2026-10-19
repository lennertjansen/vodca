import type { Envelope } from "vodca-client";
import { type Mapped, payloadOf, reply } from "./reply.ts";

/** Spec 02: what the vodca OpenCode plugin sends on `session.idle`. */
export function mapOpenCode(env: Envelope): Mapped {
  const p = payloadOf(env);
  if (typeof p === "string") return { ok: false, reason: p };
  if (p["hook_event_name"] !== "session.idle")
    return { ok: false, reason: `hook_event_name ${String(p["hook_event_name"])}` };
  return reply(env, p["text"], {
    session: p["session_id"],
    prompt: p["message_id"],
    cwd: p["cwd"],
  });
}
