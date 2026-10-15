import { sourceOf } from "./chars.ts";
import { type RenderOptions, renderBlocks } from "./render.ts";
import { type Segment, segment } from "./segment.ts";

export interface Script {
  segments: Segment[];
  total_chars: number;
}

export interface ScriptOptions extends RenderOptions {
  /** Spec 05: segments starting past this many rendered code points are dropped. */
  maxChars?: number;
}

export function buildScript(source: string, opts: ScriptOptions = {}): Script {
  let segments = segment(renderBlocks(source, opts));
  if (opts.maxChars !== undefined) {
    let seen = 0;
    const kept: Segment[] = [];
    for (const s of segments) {
      if (seen >= opts.maxChars) break;
      kept.push(s);
      seen += [...s.text].length;
    }
    segments = kept;
  }
  return { segments, total_chars: segments.reduce((n, s) => n + [...s.text].length, 0) };
}

/** Item code point for a code point of a segment's rendered text. */
export function itemOffset(seg: Segment, textCp: number): number {
  return sourceOf(seg.spans, textCp, seg.src_start);
}
