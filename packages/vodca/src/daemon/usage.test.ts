import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { addUsage, pruneLedger, usageTotals } from "./usage.ts";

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
    assert.equal(pruneLedger(p, now), 1);
    assert.equal(pruneLedger(p, now), 0);
    assert.equal(readFileSync(p, "utf8").trim().split("\n").length, 4);
    const base = { chars_today: 10, chars_month: 20, credits_today: 1, credits_month: 2 };
    const sample = {
      ts: today,
      item_id: "01A",
      segment: 0,
      chars: 5,
      credits: 3,
      request_id: null,
      status: "ok" as const,
      ttfb_ms: null,
      total_ms: 1,
    };
    assert.deepEqual(addUsage(base, sample), {
      chars_today: 15,
      chars_month: 25,
      credits_today: 4,
      credits_month: 5,
    });
    assert.deepEqual(addUsage(base, { ...sample, status: "rejected" }), base);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
