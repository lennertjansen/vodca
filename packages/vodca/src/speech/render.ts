import type { Nodes, Parent, Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

/** A block of speakable text with its source range in code points of the original text. */
export interface Block {
  text: string;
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
  const toCp = codePointIndex(source);
  const blocks: Block[] = [];
  for (const node of tree.children) visitBlock(node, blocks, toCp, false);
  return blocks.filter((b) => b.text.length > 0);
}

export function renderText(source: string): string {
  return renderBlocks(source)
    .map((b) => b.text)
    .join("\n\n");
}

function visitBlock(
  node: Nodes,
  out: Block[],
  toCp: (utf16: number) => number,
  inHeading: boolean,
): void {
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
      push(node, out, toCp, true);
      return;
    case "paragraph":
      push(node, out, toCp, inHeading);
      return;
    case "list":
      for (const item of node.children) visitBlock(item, out, toCp, inHeading);
      return;
    case "listItem":
    case "blockquote":
      for (const child of node.children) visitBlock(child, out, toCp, inHeading);
      return;
    default:
      if ("children" in node)
        for (const child of (node as Parent).children) visitBlock(child, out, toCp, inHeading);
  }
}

function push(node: Nodes, out: Block[], toCp: (utf16: number) => number, heading: boolean): void {
  const text = inlineText(node).replace(/\s+/g, " ").trim();
  const start = node.position?.start.offset ?? 0;
  const end = node.position?.end.offset ?? start;
  out.push({ text, src_start: toCp(start), src_end: toCp(end), heading });
}

function inlineText(node: Nodes): string {
  switch (node.type) {
    case "text":
    case "inlineCode":
      return node.value;
    case "image":
    case "imageReference":
    case "html":
    case "footnoteReference":
      return "";
    case "break":
      return " ";
    case "link":
    case "linkReference":
    case "emphasis":
    case "strong":
    case "delete":
    case "paragraph":
    case "heading":
      return node.children.map(inlineText).join("");
    default:
      return "children" in node ? (node as Parent).children.map(inlineText).join("") : "";
  }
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
