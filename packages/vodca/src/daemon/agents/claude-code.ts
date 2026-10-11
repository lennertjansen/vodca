import { createHash } from "node:crypto";
import type { Envelope, Item } from "vodca-client";

export type Mapped =
  | { ok: true; item: Omit<Item, "id" | "received_at"> }
  | { ok: false; reason: string };

/** Spec 02: Claude Code Stop payload to an inbox item. */
export function mapClaudeCode(env: Envelope): Mapped {
  const p = env.payload;
  if (typeof p !== "object" || p === null) return { ok: false, reason: "payload not an object" };
  const payload = p as Record<string, unknown>;
  if (payload["hook_event_name"] !== "Stop") {
    return { ok: false, reason: `hook_event_name ${String(payload["hook_event_name"])}` };
  }
  if ("cursor_version" in payload) return { ok: false, reason: "cursor replay of claude hooks" };
  const msg = payload["last_assistant_message"];
  if (typeof msg !== "string" || msg.trim() === "")
    return { ok: false, reason: "empty last_assistant_message" };
  const text = msg.trim();
  return {
    ok: true,
    item: {
      kind: "reply",
      agent: "claude-code",
      text,
      text_hash: sha256(text),
      source: {
        session_id: str(payload["session_id"]),
        prompt_id: str(payload["prompt_id"]),
        cwd: str(payload["cwd"]) ?? env.cwd,
        host: env.host,
        app_bundle_id: null,
      },
    },
  };
}

function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
