import { existsSync, readFileSync } from "node:fs";

export interface UsageTotals {
  chars_today: number;
  chars_month: number;
}

/** Sums the usage ledger. Cost header when present, else characters. */
export function usageTotals(path: string, now = new Date()): UsageTotals {
  if (!existsSync(path)) return { chars_today: 0, chars_month: 0 };
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  let today = 0;
  let month = 0;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let e: { ts?: string; chars?: number; cost?: number | null; status?: string };
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.status && e.status !== "ok") continue;
    const t = Date.parse(e.ts ?? "");
    if (!Number.isFinite(t)) continue;
    const n = typeof e.cost === "number" ? e.cost : (e.chars ?? 0);
    if (t >= monthStart) month += n;
    if (t >= dayStart) today += n;
  }
  return { chars_today: today, chars_month: month };
}
