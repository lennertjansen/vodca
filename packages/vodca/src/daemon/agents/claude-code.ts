import type { Envelope } from "vodca-client";
import { type Mapped, payloadOf, reply } from "./reply.ts";

/** Spec 02: Claude Code Stop payload to an inbox item. */
export function mapClaudeCode(env: Envelope): Mapped {
  const p = payloadOf(env);
  if (typeof p === "string") return { ok: false, reason: p };
  // Cursor runs Claude Code hooks too, without the text; its own hook captures the reply.
  if ("cursor_version" in p)
    return { ok: false, reason: "cursor replay of claude hooks", skip: true };
  if (p["hook_event_name"] !== "Stop")
    return { ok: false, reason: `hook_event_name ${String(p["hook_event_name"])}` };
  return reply(env, p["last_assistant_message"], {
    session: p["session_id"],
    prompt: p["prompt_id"],
    cwd: p["cwd"],
  });
}
