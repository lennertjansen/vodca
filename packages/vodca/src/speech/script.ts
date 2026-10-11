import { renderBlocks } from "./render.ts";
import { type Segment, segment } from "./segment.ts";

export interface Script {
  segments: Segment[];
  total_chars: number;
}

export function buildScript(source: string): Script {
  const segments = segment(renderBlocks(source));
  return { segments, total_chars: segments.reduce((n, s) => n + [...s.text].length, 0) };
}
