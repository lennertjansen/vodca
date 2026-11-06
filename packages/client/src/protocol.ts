import { z } from "zod";

export const PROTOCOL_VERSION = 1;

export const HostSchema = z.object({
  bundle_id: z.string().nullable(),
  entrypoint: z.string().nullable(),
  term_program: z.string().nullable(),
});
export type Host = z.infer<typeof HostSchema>;

export const EnvelopeSchema = z.object({
  v: z.literal(1),
  agent: z.string().min(1),
  received_at: z.iso.datetime(),
  cwd: z.string(),
  host: HostSchema,
  argv: z.array(z.string()),
  payload: z.unknown().optional(),
  payload_raw: z.string().optional(),
});
export type Envelope = z.infer<typeof EnvelopeSchema>;

export const ItemKindSchema = z.enum(["reply", "selection", "manual"]);
export type ItemKind = z.infer<typeof ItemKindSchema>;

export const ItemSourceSchema = z.object({
  session_id: z.string().nullable(),
  prompt_id: z.string().nullable(),
  cwd: z.string().nullable(),
  host: HostSchema.nullable(),
  app_bundle_id: z.string().nullable(),
});
export type ItemSource = z.infer<typeof ItemSourceSchema>;

/** Spec 06 recovery anchor: where playback of this item last was. */
export const AnchorSchema = z.object({
  segment: z.number().int().nonnegative(),
  /** Code point in the segment's rendered text. */
  text_cp: z.number().int().nonnegative(),
  /** Item code point. */
  offset_cp: z.number().int().nonnegative(),
});
export type Anchor = z.infer<typeof AnchorSchema>;

export const ItemSchema = z.object({
  id: z.string(),
  kind: ItemKindSchema,
  agent: z.string(),
  received_at: z.string(),
  text: z.string(),
  text_hash: z.string(),
  source: ItemSourceSchema,
  /** Spoken as written: no markdown or speech rules, redaction only (spec 04). */
  raw: z.boolean().optional(),
  last_position: AnchorSchema.nullable().optional(),
});
export type Item = z.infer<typeof ItemSchema>;

/** Spec 04: rendered text mapped back to item code points. */
export const SpanSchema = z.object({
  text_start: z.number().int().nonnegative(),
  src_start: z.number().int().nonnegative(),
  length: z.number().int().positive(),
});
export const SegmentSchema = z.object({
  index: z.number().int().nonnegative(),
  text: z.string(),
  src_start: z.number().int().nonnegative(),
  src_end: z.number().int().nonnegative(),
  spans: z.array(SpanSchema),
});
export const ScriptSchema = z.object({
  segments: z.array(SegmentSchema),
  total_chars: z.number().int().nonnegative(),
});
export type Script = z.infer<typeof ScriptSchema>;

export const ItemWithScriptSchema = ItemSchema.extend({ script: ScriptSchema });
export type ItemWithScript = z.infer<typeof ItemWithScriptSchema>;

export const ItemSummarySchema = ItemSchema.omit({
  text: true,
  text_hash: true,
  last_position: true,
}).extend({
  chars: z.number().int(),
  preview: z.string(),
});
export type ItemSummary = z.infer<typeof ItemSummarySchema>;

export const PlaybackStatusSchema = z.enum([
  "idle",
  "loading",
  "playing",
  "paused",
  "ended",
  "error",
]);
export type PlaybackStatus = z.infer<typeof PlaybackStatusSchema>;
export const PausedReasonSchema = z.enum(["user", "device", "sleep", "underrun"]);

export const PlaybackErrorSchema = z.object({ code: z.string(), message: z.string() });

export const PlaybackSchema = z.object({
  status: PlaybackStatusSchema,
  item_id: z.string().nullable(),
  segment: z.number().int(),
  offset_cp: z.number().int(),
  frame: z.number().int(),
  rate: z.number(),
  paused_reason: PausedReasonSchema.nullable(),
  error: PlaybackErrorSchema.nullable(),
});
export type Playback = z.infer<typeof PlaybackSchema>;

/** Actions a hotkey can trigger. The helper maps each to an RPC. */
export const HotkeyActionSchema = z.enum([
  "speak_selection",
  "read_latest",
  "toggle",
  "stop",
  "back",
  "forward",
  "faster",
  "slower",
]);
export type HotkeyAction = z.infer<typeof HotkeyActionSchema>;

export const HotkeyStatusSchema = z.object({
  action: HotkeyActionSchema,
  chord: z.string(),
  ok: z.boolean(),
  error: z.string().nullable(),
});

/** What the helper reports about itself after registering hotkeys and checking permissions. */
export const HelperReportSchema = z.object({
  version: z.string(),
  accessibility: z.boolean(),
  hotkeys: z.array(HotkeyStatusSchema),
});
export type HelperReport = z.infer<typeof HelperReportSchema>;

export const StateSchema = z.object({
  revision: z.number().int(),
  playback: PlaybackSchema,
  sink: z.object({ connected: z.boolean(), client: z.string().nullable() }),
  helper: HelperReportSchema.nullable(),
  latest_item_id: z.string().nullable(),
  /** M6: agent replies waiting to auto-play, oldest first. */
  queue: z.array(z.string()),
  usage: z.object({
    chars_today: z.number().int(),
    chars_month: z.number().int(),
    credits_today: z.number(),
    credits_month: z.number(),
  }),
});
export type State = z.infer<typeof StateSchema>;

export const PositionSchema = z.object({
  item_id: z.string(),
  segment: z.number().int(),
  frame: z.number().int(),
  offset_cp: z.number().int(),
  rate: z.number(),
  at: z.number(),
});
export type Position = z.infer<typeof PositionSchema>;

export const HelloParamsSchema = z.object({
  client: z.string().min(1),
  version: z.string(),
  protocol: z.number().int(),
});
export type HelloParams = z.infer<typeof HelloParamsSchema>;

export const HelloResultSchema = z.object({
  daemon_version: z.string(),
  build: z.string(),
  protocol: z.number().int(),
  state: StateSchema,
});
export type HelloResult = z.infer<typeof HelloResultSchema>;

export const ErrorCode = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  protocolMismatch: -32010,
  noSink: -32020,
  restarting: -32023,
  noItem: -32021,
  invalidPosition: -32022,
  providerAuth: -32030,
  providerLimit: -32031,
  providerError: -32032,
  budgetExceeded: -32040,
} as const;
export type ErrorCodeName = keyof typeof ErrorCode;

const Id = z.union([z.number(), z.string()]);

export const RequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: Id,
  method: z.string(),
  params: z.unknown().optional(),
});
export type Request = z.infer<typeof RequestSchema>;

export const NotificationSchema = z.object({
  jsonrpc: z.literal("2.0"),
  method: z.string(),
  params: z.unknown().optional(),
});
export type Notification = z.infer<typeof NotificationSchema>;

export const RpcErrorSchema = z.object({
  code: z.number().int(),
  message: z.string(),
  data: z.unknown().optional(),
});
export type RpcError = z.infer<typeof RpcErrorSchema>;

export const ResponseSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: Id.nullable(),
  result: z.unknown().optional(),
  error: RpcErrorSchema.optional(),
});
export type Response = z.infer<typeof ResponseSchema>;

export const MessageSchema = z.union([RequestSchema, NotificationSchema, ResponseSchema]);
export type Message = z.infer<typeof MessageSchema>;

export const schemas = {
  HelperReport: HelperReportSchema,
  Script: ScriptSchema,
  ItemWithScript: ItemWithScriptSchema,
  Envelope: EnvelopeSchema,
  Item: ItemSchema,
  ItemSummary: ItemSummarySchema,
  State: StateSchema,
  Position: PositionSchema,
  HelloParams: HelloParamsSchema,
  HelloResult: HelloResultSchema,
  Request: RequestSchema,
  Notification: NotificationSchema,
  Response: ResponseSchema,
};
