import { existsSync, readFileSync } from "node:fs";
import { parse } from "smol-toml";
import { z } from "zod";

export const ConfigSchema = z.object({
  tts: z
    .object({
      provider: z.literal("elevenlabs").default("elevenlabs"),
      model: z.string().default("eleven_v4_turbo"),
      voice: z.string().default("SAz9YHcvj6GT2YYXdXww"),
      format: z.literal("pcm_24000").default("pcm_24000"),
    })
    .prefault({}),
  playback: z.object({ rate: z.number().min(0.75).max(2).default(1) }).prefault({}),
  capture: z
    .object({ auto_play: z.boolean().default(false), chime: z.boolean().default(false) })
    .prefault({}),
  limits: z
    .object({
      max_item_chars: z.number().int().positive().default(20000),
      daily_char_budget: z.number().int().nonnegative().default(0),
    })
    .prefault({}),
  hotkeys: z.record(z.string(), z.string()).prefault({}),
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
  // Spec 00: capture policy lands in M6. Enabling it now has no effect, say so.
  if (parsed.data.capture.auto_play)
    warnings.push("config: capture.auto_play is not implemented yet, ignored");
  if (parsed.data.capture.chime)
    warnings.push("config: capture.chime is not implemented yet, ignored");
  return { config: parsed.data, warnings };
}

function unknownKeys(raw: unknown, schema: typeof ConfigSchema): string[] {
  if (typeof raw !== "object" || raw === null) return [];
  const known = new Set(Object.keys(schema.shape));
  return Object.keys(raw).filter((k) => !known.has(k));
}
