import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { usageTotals } from "./usage.ts";

test("characters and credits are separate, billed failures and aborts count, rejections do not", () => {
  const dir = mkdtempSync(join(tmpdir(), "vodca-usage-"));
  try {
    const p = join(dir, "usage.jsonl");
    const now = new Date();
    const today = now.toISOString();
    const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 15).toISOString();
    const lines = [
      { ts: today, chars: 100, credits: 5, status: "ok" },
      { ts: today, chars: 200, credits: 10, status: "failed" },
      { ts: today, chars: 300, credits: null, status: "aborted" },
      { ts: today, chars: 400, credits: null, status: "rejected" },
      { ts: lastMonth, chars: 1000, credits: 50, status: "ok" },
    ];
    writeFileSync(p, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
    assert.deepEqual(usageTotals(p, now), {
      chars_today: 600,
      chars_month: 600,
      credits_today: 15,
      credits_month: 15,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
