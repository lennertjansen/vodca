import { createHash } from "node:crypto";
import type { Envelope, Item } from "vodca-client";

/**
 * `skip`: a payload vodca knows and never wants (Cursor replaying Claude Code hooks). Dropped
 * quietly instead of quarantined, so quarantine only holds what needs a look.
 */
export type Mapped =
  | { ok: true; item: Omit<Item, "id" | "received_at"> }
  | { ok: false; reason: string; skip?: true };

/** The payload as an object, or the reason it is not one. */
export function payloadOf(env: Envelope): Record<string, unknown> | string {
  const p = env.payload;
  return typeof p === "object" && p !== null && !Array.isArray(p)
    ? (p as Record<string, unknown>)
    : "payload not an object";
}

/** A reply item from an agent's final text; empty text is not an item. */
export function reply(
  env: Envelope,
  text: unknown,
  ids: { session: unknown; prompt: unknown; cwd: unknown },
): Mapped {
  if (typeof text !== "string" || text.trim() === "")
    return { ok: false, reason: "empty reply text" };
  const t = text.trim();
  return {
    ok: true,
    item: {
      kind: "reply",
      agent: env.agent,
      text: t,
      text_hash: sha256(t),
      source: {
        session_id: str(ids.session),
        prompt_id: str(ids.prompt),
        cwd: str(ids.cwd) ?? env.cwd,
        host: env.host,
        app_bundle_id: null,
      },
    },
  };
}

export function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
