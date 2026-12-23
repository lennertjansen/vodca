import { existsSync, readFileSync } from "node:fs";
import { parse } from "smol-toml";
import { z } from "zod";

/** `[capture.sources.<agent>]`: unset keys fall back to `[capture]`. `enabled = false` drops the agent's replies. */
export const SourceRuleSchema = z
  .object({
    enabled: z.boolean().optional(),
    auto_play: z.boolean().optional(),
    chime: z.boolean().optional(),
  })
  .strict();
export type SourceRule = z.infer<typeof SourceRuleSchema>;

export const ConfigSchema = z.object({
  tts: z
    .object({
      provider: z.literal("elevenlabs").default("elevenlabs"),
      model: z.string().default("eleven_v4_turbo"),
      voice: z.string().default("SAz9YHcvj6GT2YYXdXww"),
      format: z.literal("pcm_24000").default("pcm_24000"),
    })
    .prefault({}),
  playback: z
    .object({
      rate: z.number().min(0.75).max(2).default(1),
      /** Speed steps for faster/slower hotkeys. Listening test 2026-10-14: 1.5 usable but not pleasant. */
      rate_steps: z.array(z.number().min(0.75).max(2)).min(1).default([1, 1.1, 1.25, 1.4]),
      /** Seconds moved by the back/forward hotkeys. */
      skip_seconds: z.number().positive().max(60).default(10),
    })
    .prefault({}),
  /** Spec 00, M6: what happens when a reply is captured. Per-agent rules override the defaults. */
  capture: z
    .object({
      auto_play: z.boolean().default(false),
      chime: z.boolean().default(false),
      sources: z.record(z.string(), SourceRuleSchema).default({}),
    })
    .prefault({}),
  speech: z
    .object({
      code_blocks: z.enum(["skip", "announce", "read"]).default("skip"),
      redact: z.boolean().default(true),
    })
    .prefault({}),
  limits: z
    .object({
      max_item_chars: z.number().int().positive().default(20000),
      daily_char_budget: z.number().int().nonnegative().default(0),
      /** Replies waiting to auto-play; past this, new ones are captured but not queued. */
      max_queue: z.number().int().min(0).max(100).default(10),
    })
    .prefault({}),
  /** M7: `auto` shows the floating player when playback starts and hides it after; `manual` only from the menu bar. */
  player: z.object({ show: z.enum(["auto", "manual"]).default("auto") }).prefault({}),
  /** Provisional defaults: ctrl+alt+cmd keeps clear of Wispr Flow's ctrl+alt chords. Empty string disables. */
  hotkeys: z
    .object({
      speak_selection: z.string().default("ctrl+alt+cmd+s"),
      read_latest: z.string().default("ctrl+alt+cmd+r"),
      toggle: z.string().default("ctrl+alt+cmd+p"),
      stop: z.string().default("ctrl+alt+cmd+period"),
      back: z.string().default("ctrl+alt+cmd+left"),
      forward: z.string().default("ctrl+alt+cmd+right"),
      faster: z.string().default("ctrl+alt+cmd+up"),
      slower: z.string().default("ctrl+alt+cmd+down"),
    })
    .prefault({}),
});
export type Config = z.infer<typeof ConfigSchema>;

export interface LoadedConfig {
  config: Config;
  warnings: string[];
}

export function loadConfig(path: string): LoadedConfig {
  const warnings: string[] = [];
  let raw: unknown = {};
  if (existsSync(path)) {
    try {
      raw = parse(readFileSync(path, "utf8"));
    } catch (e) {
      warnings.push(`config unreadable, using defaults: ${String(e)}`);
      raw = {};
    }
  }
  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success) {
    warnings.push(
      `config invalid, using defaults: ${parsed.error.issues[0]?.message ?? "unknown"}`,
    );
    return { config: ConfigSchema.parse({}), warnings };
  }
  for (const key of unknownKeys(raw, ConfigSchema)) warnings.push(`config: unknown key ${key}`);
  return { config: parsed.data, warnings };
}

function unknownKeys(raw: unknown, schema: typeof ConfigSchema): string[] {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return [];
  const shape = schema.shape as Record<string, z.ZodType>;
  const out: string[] = [];
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const section = shape[key];
    if (!section) {
      out.push(key);
      continue;
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) continue;
    const inner = unwrapObject(section);
    if (!inner) continue;
    for (const sub of Object.keys(value as Record<string, unknown>)) {
      if (!Object.hasOwn(inner.shape, sub)) out.push(`${key}.${sub}`);
    }
  }
  return out;
}

function unwrapObject(t: z.ZodType): z.ZodObject<z.ZodRawShape> | null {
  let cur: unknown = t;
  while (cur && typeof cur === "object") {
    if (cur instanceof z.ZodObject) return cur;
    if ("unwrap" in cur && typeof (cur as { unwrap?: unknown }).unwrap === "function") {
      cur = (cur as { unwrap(): unknown }).unwrap();
    } else break;
  }
  return null;
}
