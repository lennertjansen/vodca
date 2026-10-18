import type { Anchor } from "vodca-client";
import { renderedOf, sourceOf } from "./chars.ts";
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

/**
 * A saved position against a script that may have been rebuilt under other rules or config
 * (review 08). Kept when its segment still maps to the same item offset; otherwise found again by
 * item offset. An offset in source that is no longer spoken resumes at the next spoken segment;
 * past the end, from the start.
 */
export function resolveAnchor(script: Script, a: Anchor): Anchor {
  const segs = script.segments;
  const same = segs[a.segment];
  if (same && a.text_cp <= [...same.text].length && itemOffset(same, a.text_cp) === a.offset_cp)
    return a;
  const inside = segs.find((s) => s.src_start <= a.offset_cp && a.offset_cp < s.src_end);
  if (inside)
    return {
      segment: inside.index,
      text_cp: renderedOf(inside.spans, a.offset_cp),
      offset_cp: a.offset_cp,
    };
  const next = segs.find((s) => s.src_start > a.offset_cp);
  if (next) return { segment: next.index, text_cp: 0, offset_cp: next.src_start };
  return { segment: 0, text_cp: 0, offset_cp: segs[0]?.src_start ?? 0 };
}
