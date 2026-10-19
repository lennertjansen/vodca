import type { Envelope } from "vodca-client";
import { type Mapped, payloadOf, reply } from "./reply.ts";

/** Spec 02: Claude Code Stop payload to an inbox item. */
export function mapClaudeCode(env: Envelope): Mapped {
  const p = payloadOf(env);
  if (typeof p === "string") return { ok: false, reason: p };
  if (p["hook_event_name"] !== "Stop")
    return { ok: false, reason: `hook_event_name ${String(p["hook_event_name"])}` };
  if ("cursor_version" in p) return { ok: false, reason: "cursor replay of claude hooks" };
  return reply(env, p["last_assistant_message"], {
    session: p["session_id"],
    prompt: p["prompt_id"],
    cwd: p["cwd"],
  });
}
