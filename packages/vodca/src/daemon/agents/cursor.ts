import type { Envelope } from "vodca-client";
import { type Mapped, payloadOf, reply } from "./reply.ts";

/** Spec 02: Cursor `afterAgentResponse` (`~/.cursor/hooks.json`). One conversation is a session. */
export function mapCursor(env: Envelope): Mapped {
  const p = payloadOf(env);
  if (typeof p === "string") return { ok: false, reason: p };
  if (p["hook_event_name"] !== "afterAgentResponse")
    return { ok: false, reason: `hook_event_name ${String(p["hook_event_name"])}` };
  const roots = p["workspace_roots"];
  return reply(env, p["text"], {
    session: p["conversation_id"],
    prompt: p["generation_id"],
    cwd: Array.isArray(roots) ? roots[0] : null,
  });
}
