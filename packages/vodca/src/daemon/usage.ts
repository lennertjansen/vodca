import { appendFileSync, existsSync, readFileSync } from "node:fs";

/** One line per provider attempt. Spec 05. */
export interface LedgerEntry {
  ts: string;
  item_id: string;
  segment: number;
  /** Code points sent as `text`. */
  chars: number;
  /** `character-cost` header, provider credits; null when unknown. */
  credits: number | null;
  request_id: string | null;
  /** ok: completed. aborted: cancelled after the provider accepted it. failed: error after headers. rejected: error before the provider accepted it. */
  status: "ok" | "aborted" | "failed" | "rejected";
  ttfb_ms: number | null;
  total_ms: number;
}

export interface UsageTotals {
  chars_today: number;
  chars_month: number;
  credits_today: number;
  credits_month: number;
}

/** Everything the provider accepted counts: completed, aborted and mid-stream failures are all billed (S1). */
export function usageTotals(path: string, now = new Date()): UsageTotals {
  const t: UsageTotals = { chars_today: 0, chars_month: 0, credits_today: 0, credits_month: 0 };
  if (!existsSync(path)) return t;
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let e: Partial<LedgerEntry> & { cost?: number | null };
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.status === "rejected") continue;
    const ts = Date.parse(e.ts ?? "");
    if (!Number.isFinite(ts) || ts < monthStart) continue;
    const chars = typeof e.chars === "number" ? e.chars : 0;
    // Older lines called credits "cost".
    const credits =
      typeof e.credits === "number" ? e.credits : typeof e.cost === "number" ? e.cost : 0;
    t.chars_month += chars;
    t.credits_month += credits;
    if (ts >= dayStart) {
      t.chars_today += chars;
      t.credits_today += credits;
    }
  }
  return t;
}

export function appendLedger(path: string, e: LedgerEntry): void {
  appendFileSync(path, `${JSON.stringify(e)}\n`, { mode: 0o600 });
}
