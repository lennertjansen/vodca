import type { Nodes, Parent, Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { type MappedChar, normalizeWhitespace, toText } from "./chars.ts";

/** A block of speakable text, each code point mapped to the item code point it came from. */
export interface Block {
  text: string;
  chars: MappedChar[];
  src_start: number;
  src_end: number;
  heading: boolean;
}

/** Spec 04, M1 rules. Pure. */
export function renderBlocks(source: string): Block[] {
  const tree: Root = fromMarkdown(source, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
  const ctx: Ctx = { source, toCp: codePointIndex(source) };
  const blocks: Block[] = [];
  for (const node of tree.children) visitBlock(node, blocks, ctx);
  return blocks.filter((b) => b.chars.length > 0);
}

export function renderText(source: string): string {
  return renderBlocks(source)
    .map((b) => b.text)
    .join("\n\n");
}

interface Ctx {
  source: string;
  toCp: (utf16: number) => number;
}

function visitBlock(node: Nodes, out: Block[], ctx: Ctx): void {
  switch (node.type) {
    case "code":
    case "html":
    case "thematicBreak":
    case "table":
    case "definition":
    case "footnoteDefinition":
    case "yaml":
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

function push(node: Nodes, out: Block[], ctx: Ctx, heading: boolean): void {
  const chars = normalizeWhitespace(inlineChars(node, ctx));
  const start = ctx.toCp(node.position?.start.offset ?? 0);
  const end = ctx.toCp(node.position?.end.offset ?? 0);
  out.push({ text: toText(chars), chars, src_start: start, src_end: end, heading });
}

function inlineChars(node: Nodes, ctx: Ctx): MappedChar[] {
  switch (node.type) {
    case "text":
      return verbatim(node.value, node.position?.start.offset, node.position?.end.offset, ctx);
    case "inlineCode": {
      const s = node.position?.start.offset;
      const e = node.position?.end.offset;
      if (s === undefined || e === undefined) return unmapped(node.value);
      const raw = ctx.source.slice(s, e);
      const at = raw.indexOf(node.value);
      return at < 0
        ? unmapped(node.value)
        : verbatim(node.value, s + at, s + at + node.value.length, ctx);
    }
    case "image":
    case "imageReference":
    case "html":
    case "footnoteReference":
      return [];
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
