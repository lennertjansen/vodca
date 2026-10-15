import type { Nodes, Parent, Root, Table } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { inserted, type MappedChar, normalizeWhitespace, origin, toText } from "./chars.ts";
import { expandNumbers } from "./numbers.ts";
import { redact } from "./redact.ts";
import { speakInlineCode, speakProsePaths, speakSymbols, speakUrls } from "./rules.ts";

/** A block of speakable text, each code point mapped to the item code point it came from. */
export interface Block {
  text: string;
  chars: MappedChar[];
  src_start: number;
  src_end: number;
  heading: boolean;
}

export type CodeBlocks = "skip" | "announce" | "read";
/** Per-model normalization (spec 04): `expand` spells out numbers and units for models that do not. */
export type Profile = "plain" | "expand";

export interface RenderOptions {
  codeBlocks?: CodeBlocks;
  profile?: Profile;
  /** Secret redaction. On unless explicitly turned off. */
  redact?: boolean;
  /** Skip markdown and speech rules; paragraphs as written. Redaction still applies. */
  raw?: boolean;
}

/** Tables with at most this many body rows are read; larger ones are only announced. */
export const MAX_READ_ROWS = 5;

/** Spec 04. Pure. */
export function renderBlocks(source: string, opts: RenderOptions = {}): Block[] {
  const ctx: Ctx = { source, toCp: codePointIndex(source), opts };
  const blocks: Block[] = [];
  if (opts.raw) rawBlocks(blocks, ctx);
  else {
    const tree: Root = fromMarkdown(source, {
      extensions: [gfm()],
      mdastExtensions: [gfmFromMarkdown()],
    });
    for (const node of tree.children) visitBlock(node, blocks, ctx);
  }
  return blocks.filter((b) => b.chars.length > 0);
}

export function renderText(source: string, opts: RenderOptions = {}): string {
  return renderBlocks(source, opts)
    .map((b) => b.text)
    .join("\n\n");
}

/** Model id to normalization profile: Flash does not normalize numbers itself (S1). */
export function profileFor(model: string): Profile {
  return /flash/.test(model) ? "expand" : "plain";
}

interface Ctx {
  source: string;
  toCp: (utf16: number) => number;
  opts: RenderOptions;
}

function visitBlock(node: Nodes, out: Block[], ctx: Ctx): void {
  switch (node.type) {
    case "html":
    case "thematicBreak":
    case "definition":
    case "footnoteDefinition":
    case "yaml":
      return;
    case "code":
      code(node, out, ctx);
      return;
    case "table":
      table(node, out, ctx);
      return;
    case "heading":
      push(node, out, ctx, true);
      return;
    case "paragraph":
      push(node, out, ctx, false);
      return;
    default:
      if ("children" in node)
        for (const child of (node as Parent).children) visitBlock(child, out, ctx);
  }
}

function code(node: Nodes & { type: "code" }, out: Block[], ctx: Ctx): void {
  const mode = ctx.opts.codeBlocks ?? "skip";
  if (mode === "skip") return;
  const [start, end] = range(node, ctx);
  if (mode === "announce") {
    emit(out, inserted("Code omitted.", start), start, end, false, ctx, false);
    return;
  }
  // Read: the code as one block, lines joined. Mapped when the value sits verbatim in the source.
  const s = node.position?.start.offset ?? 0;
  const at = ctx.source.indexOf(node.value, s);
  const e = node.position?.end.offset ?? ctx.source.length;
  const chars =
    node.value && at >= 0 && at + node.value.length <= e
      ? verbatim(node.value, at, at + node.value.length, ctx)
      : inserted(node.value, start);
  emit(out, chars, start, end, false, ctx, true);
}

function table(node: Table, out: Block[], ctx: Ctx): void {
  const [start, end] = range(node, ctx);
  const body = Math.max(0, node.children.length - 1);
  const read = body > 0 && body <= MAX_READ_ROWS;
  const what = `Table with ${body} ${body === 1 ? "row" : "rows"}${read ? "." : ", skipped."}`;
  emit(out, inserted(what, start), start, end, false, ctx, false);
  if (!read) return;
  for (const row of node.children) {
    const chars: MappedChar[] = [];
    for (const cell of row.children) {
      const cellChars = trimChars(inlineChars(cell, ctx));
      if (cellChars.length === 0) continue;
      if (chars.length) chars.push(...inserted(", ", origin(cellChars[0] as MappedChar)));
      chars.push(...cellChars);
    }
    const last = chars.at(-1);
    if (last && !/[.!?]/.test(last.ch)) chars.push(...inserted(".", origin(last)));
    const [rs, re] = range(row, ctx);
    emit(out, chars, rs, re, false, ctx, true);
  }
}

function trimChars(chars: MappedChar[]): MappedChar[] {
  let a = 0;
  let b = chars.length;
  while (a < b && /\s/.test(chars[a]?.ch ?? "")) a++;
  while (b > a && /\s/.test(chars[b - 1]?.ch ?? "")) b--;
  return chars.slice(a, b);
}

/** Raw mode: blank-line separated paragraphs, verbatim. */
function rawBlocks(out: Block[], ctx: Ctx): void {
  const re = /\S[\s\S]*?(?=\n[ \t]*\n|\s*$)/g;
  for (let m = re.exec(ctx.source); m; m = re.exec(ctx.source)) {
    const chars = verbatim(m[0], m.index, m.index + m[0].length, ctx);
    emit(out, chars, ctx.toCp(m.index), ctx.toCp(m.index + m[0].length), false, ctx, false);
  }
}

function range(node: Nodes, ctx: Ctx): [number, number] {
  return [ctx.toCp(node.position?.start.offset ?? 0), ctx.toCp(node.position?.end.offset ?? 0)];
}

/** Block-level passes, in order: redaction first so no later rule can split a key. */
function finish(chars: MappedChar[], ctx: Ctx, rules: boolean): MappedChar[] {
  let out = ctx.opts.redact === false ? chars : redact(chars);
  if (rules) {
    out = speakUrls(out);
    out = speakProsePaths(out);
    out = speakSymbols(out);
    if (ctx.opts.profile === "expand") out = expandNumbers(out);
  }
  return normalizeWhitespace(out);
}

function emit(
  out: Block[],
  chars: MappedChar[],
  start: number,
  end: number,
  heading: boolean,
  ctx: Ctx,
  rules: boolean,
): void {
  const done = finish(chars, ctx, rules && !ctx.opts.raw);
  out.push({ text: toText(done), chars: done, src_start: start, src_end: end, heading });
}

function push(node: Nodes, out: Block[], ctx: Ctx, heading: boolean): void {
  const [start, end] = range(node, ctx);
  emit(out, inlineChars(node, ctx), start, end, heading, ctx, true);
}

function inlineChars(node: Nodes, ctx: Ctx): MappedChar[] {
  switch (node.type) {
    case "text":
      return verbatim(node.value, node.position?.start.offset, node.position?.end.offset, ctx);
    case "inlineCode": {
      const s = node.position?.start.offset;
      const e = node.position?.end.offset;
      if (s === undefined || e === undefined)
        return speakInlineCode(unmapped(node.value), ctx.opts.redact !== false);
      const raw = ctx.source.slice(s, e);
      const at = raw.indexOf(node.value);
      return speakInlineCode(
        at < 0
          ? inserted(node.value, ctx.toCp(s))
          : verbatim(node.value, s + at, s + at + node.value.length, ctx),
        ctx.opts.redact !== false,
      );
    }
    case "image":
    case "imageReference":
    case "footnoteReference":
      return [];
    case "html":
    case "break":
      return [{ ch: " ", src: -1 }];
    default:
      return "children" in node
        ? (node as Parent).children.flatMap((c) => inlineChars(c as Nodes, ctx))
        : [];
  }
}

/** Text whose value equals its source slice maps code point by code point; anything else (escapes, entities) is unmapped. */
function verbatim(
  value: string,
  s: number | undefined,
  e: number | undefined,
  ctx: Ctx,
): MappedChar[] {
  if (s === undefined || e === undefined || ctx.source.slice(s, e) !== value)
    return unmapped(value);
  const base = ctx.toCp(s);
  return [...value].map((ch, i) => ({ ch, src: base + i }));
}

function unmapped(value: string): MappedChar[] {
  return [...value].map((ch) => ({ ch, src: -1 }));
}

/** Maps UTF-16 offsets (what mdast reports) to code point offsets. */
function codePointIndex(s: string): (utf16: number) => number {
  const table = new Uint32Array(s.length + 1);
  let cp = 0;
  for (let i = 0; i < s.length; i++) {
    table[i] = cp;
    const code = s.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
      table[i + 1] = cp;
      i++;
    }
    cp++;
  }
  table[s.length] = cp;
  return (u) => table[Math.min(Math.max(u, 0), s.length)] ?? cp;
}
