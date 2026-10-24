import type { Envelope } from "vodca-client";
import { type Mapped, payloadOf, reply } from "./reply.ts";

/** Spec 02: Codex Stop hook (`~/.codex/hooks.json`). `turn_id` is the prompt. */
export function mapCodex(env: Envelope): Mapped {
  const p = payloadOf(env);
  if (typeof p === "string") return { ok: false, reason: p };
  if (p["hook_event_name"] !== "Stop")
    return { ok: false, reason: `hook_event_name ${String(p["hook_event_name"])}` };
  return reply(env, p["last_assistant_message"], {
    session: p["session_id"],
    prompt: p["turn_id"],
    cwd: p["cwd"],
  });
}
