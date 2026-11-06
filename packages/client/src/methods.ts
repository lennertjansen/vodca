import { z } from "zod";
import {
  HelperReportSchema,
  ItemSummarySchema,
  ItemWithScriptSchema,
  PausedReasonSchema,
  StateSchema,
} from "./protocol.ts";

/**
 * Spec 03: params and result for every method, the wire source of truth for the daemon, the CLI and
 * the helper. Unknown fields are ignored; anything else that does not parse is `invalid_params`.
 */
const Empty = z.object({}).optional();
const ItemRef = z.object({ item_id: z.string() });
const Ok = z.object({ ok: z.literal(true) });
const StreamId = z.object({ stream_id: z.string().min(1) });

export const methods = {
  status: { params: Empty, result: StateSchema },
  subscribe: { params: Empty, result: Ok },
  "spool.poll": { params: Empty, result: z.object({ ingested: z.number().int().nonnegative() }) },
  "inbox.list": {
    params: z.object({ limit: z.number().int().positive().max(500).optional() }).optional(),
    result: z.array(ItemSummarySchema),
  },
  "inbox.get": { params: z.object({ id: z.string().min(1) }), result: ItemWithScriptSchema },
  play: {
    params: z
      .object({
        item: z.string().min(1).optional(),
        segment: z.number().int().nonnegative().optional(),
        offset_cp: z.number().int().nonnegative().optional(),
      })
      .optional(),
    result: ItemRef,
  },
  speak: {
    params: z.object({
      text: z.string().min(1),
      source: z
        .object({ kind: z.enum(["selection", "manual"]), app_bundle_id: z.string().optional() })
        .optional(),
      raw: z.boolean().optional(),
    }),
    result: ItemRef,
  },
  read_latest: { params: Empty, result: ItemRef },
  "rate.step": {
    params: z.object({ direction: z.union([z.literal(1), z.literal(-1)]) }),
    result: StateSchema,
  },
  "hotkeys.get": {
    params: Empty,
    result: z.object({
      hotkeys: z.record(z.string(), z.string()),
      skip_seconds: z.number().positive(),
    }),
  },
  /** M7: what the player in the helper needs from config. */
  "player.config": {
    params: Empty,
    result: z.object({
      show: z.enum(["auto", "manual"]),
      rate_steps: z.array(z.number()),
      skip_seconds: z.number().positive(),
    }),
  },
  /**
   * The helper's executable was replaced: may it exit now? Answered inside the playback queue. On
   * yes no new stream opens on it; plays get "no audio sink" until the new helper registers.
   */
  "upgrade.helper_may_exit": { params: Empty, result: z.object({ ok: z.boolean() }) },
  "helper.report": { params: HelperReportSchema, result: Ok },
  pause: { params: Empty, result: StateSchema },
  resume: { params: Empty, result: StateSchema },
  toggle: { params: Empty, result: StateSchema },
  stop: { params: Empty, result: StateSchema },
  shutdown: { params: Empty, result: Ok },
  seek: {
    params: z.union([
      z.object({
        segment: z.number().int().nonnegative(),
        offset_cp: z.number().int().nonnegative().optional(),
      }),
      z.object({ by_seconds: z.number().finite() }),
    ]),
    result: StateSchema.extend({ approximate: z.boolean() }),
  },
  rate: { params: z.object({ value: z.number().min(0.75).max(2) }), result: StateSchema },
  "sink.register": {
    params: z.object({
      formats: z.array(z.string()).refine((f) => f.includes("pcm_s16le"), "pcm_s16le required"),
      sample_rates: z.array(z.number().int()).refine((r) => r.includes(24000), "24000 required"),
    }),
    result: Ok,
  },
} as const;

/** Daemon to helper requests, params only. Results are in `sinkResults`. */
export const sinkMethods = {
  "sink.open": StreamId.extend({ sample_rate: z.literal(24000), channels: z.literal(1) }),
  "sink.enqueue": StreamId.extend({
    frame: z.number().int().nonnegative(),
    pcm_b64: z.string().min(1),
  }),
  "sink.end": StreamId,
  "sink.flush": StreamId,
  "sink.pause": StreamId,
  "sink.resume": StreamId,
  "sink.rate": StreamId.extend({ value: z.number().min(0.5).max(3) }),
  "sink.close": StreamId,
} as const;

/** Results the helper returns. `sink.rate` reports the exact frame it froze at. */
export const sinkResults = {
  "sink.open": Ok,
  "sink.enqueue": Ok,
  "sink.end": Ok,
  "sink.flush": Ok,
  "sink.pause": Ok,
  "sink.resume": Ok,
  "sink.rate": Ok.extend({ frame: z.number().int().nonnegative().optional() }),
  "sink.close": Ok,
} as const;

/** Helper to daemon notifications. */
export const sinkNotifications = {
  "sink.position": StreamId.extend({
    frame: z.number().int().nonnegative(),
    rate: z.number().positive(),
    at: z.number(),
  }),
  "sink.state": StreamId.extend({
    state: z.enum(["buffering", "playing", "paused", "ended"]),
    reason: PausedReasonSchema.optional(),
    frame: z.number().int().nonnegative().optional(),
  }),
} as const;

export type MethodName = keyof typeof methods;
export type Params<M extends MethodName> = z.infer<(typeof methods)[M]["params"]>;
export type Result<M extends MethodName> = z.infer<(typeof methods)[M]["result"]>;
