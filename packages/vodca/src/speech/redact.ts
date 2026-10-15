import { inserted, type MappedChar, rewrite } from "./chars.ts";

/** Spec 04: known key shapes. Each must be specific enough never to eat ordinary prose. */
const KEY_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/,
  /sk-[A-Za-z0-9_-]{20,}/, // OpenAI, Anthropic (sk-ant-...)
  /sk_(?:live|test)_[A-Za-z0-9]{16,}/, // Stripe
  /sk_[a-f0-9]{40,}/, // ElevenLabs
  /gh[pousr]_[A-Za-z0-9]{30,}/,
  /github_pat_[A-Za-z0-9_]{40,}/,
  /(?:AKIA|ASIA)[0-9A-Z]{16}/,
  /xox[abposr]-[A-Za-z0-9-]{10,}/,
  /AIza[0-9A-Za-z_-]{35}/,
  /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, // JWT
];

const KEYS = new RegExp(
  `(?<![A-Za-z0-9_-])(?:${KEY_PATTERNS.map((r) => r.source).join("|")})(?![A-Za-z0-9_-])`,
  "g",
);

export const REDACTED = "redacted key";

export function redact(chars: MappedChar[]): MappedChar[] {
  return rewrite(chars, KEYS, ({ at }) => inserted(REDACTED, at));
}

export function redactText(text: string): string {
  return text.replace(KEYS, REDACTED);
}
