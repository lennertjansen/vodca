import assert from "node:assert/strict";
import { test } from "node:test";
import type { Item, PlaybackStatus } from "vodca-client";
import { silentLogger } from "../platform/log.ts";
import { ConfigSchema } from "./config.ts";
import { Policy, ruleFor, STALE_MS } from "./policy.ts";

function setup(capture: object, limits: object = {}) {
  const config = ConfigSchema.parse({ capture, limits });
  let status: PlaybackStatus = "idle";
  let chars = 0;
  const items = new Map<string, Item>();
  const played: string[] = [];
  let chimes = 0;
  const policy = new Policy({
    config: () => config,
    log: silentLogger,
    status: () => status,
    charsToday: () => chars,
    getItem: (id) => items.get(id),
    play: async (item) => {
      played.push(item.id);
      status = "playing";
    },
    chime: () => {
      chimes++;
    },
    onQueue: () => {},
  });
  const reply = (id: string, agent = "claude-code", at = new Date()): Item => {
    const it: Item = {
      id,
      kind: "reply",
      agent,
      received_at: at.toISOString(),
      text: id,
      text_hash: id,
      source: { session_id: null, prompt_id: null, cwd: null, host: null, app_bundle_id: null },
    };
    items.set(id, it);
    return it;
  };
  return {
    policy,
    played,
    reply,
    items,
    chimes: () => chimes,
    setStatus: (s: PlaybackStatus) => {
      const prev = status;
      status = s;
      policy.statusChanged(prev, s);
    },
    setChars: (n: number) => {
      chars = n;
    },
  };
}

test("source rules fall back to [capture]", () => {
  const c = ConfigSchema.parse({
    capture: { auto_play: true, sources: { codex: { auto_play: false } } },
  });
  assert.deepEqual(ruleFor(c, "codex"), { enabled: true, autoPlay: false, chime: false });
  assert.deepEqual(ruleFor(c, "cursor"), { enabled: true, autoPlay: true, chime: false });
  assert.equal(ruleFor(c, "__proto__").autoPlay, true, "no prototype lookups");
});

test("auto-play queues behind playback in order and advances on a natural end only", async () => {
  const t = setup({ auto_play: true });
  t.policy.captured(t.reply("a"));
  await Promise.resolve();
  t.policy.captured(t.reply("b"));
  t.policy.captured(t.reply("c"));
  assert.deepEqual(t.played, ["a"]);
  assert.deepEqual(t.policy.queued(), ["b", "c"]);
  t.setStatus("paused");
  assert.deepEqual(t.played, ["a"], "a pause never advances");
  t.setStatus("ended");
  await Promise.resolve();
  assert.deepEqual(t.played, ["a", "b"]);
  t.policy.clear();
  t.setStatus("ended");
  await Promise.resolve();
  assert.deepEqual(t.played, ["a", "b"], "stop cleared the queue");
});

test("queue cap, daily budget, stale captures, selections and deleted items", async () => {
  const t = setup({ auto_play: true }, { max_queue: 1, daily_char_budget: 100 });
  t.policy.captured(t.reply("a"));
  await Promise.resolve();
  t.policy.captured(t.reply("b"));
  t.policy.captured(t.reply("c"));
  assert.deepEqual(t.policy.queued(), ["b"], "c is past the cap");
  t.items.delete("b");
  t.setStatus("ended");
  await Promise.resolve();
  assert.deepEqual(t.played, ["a"], "a deleted queued item is skipped");
  t.setChars(100);
  t.policy.captured(t.reply("d"));
  await Promise.resolve();
  assert.deepEqual(t.played, ["a"], "budget spent: no auto-play");
  t.setChars(0);
  t.policy.captured(t.reply("old", "claude-code", new Date(Date.now() - STALE_MS - 1000)));
  const sel = { ...t.reply("sel"), kind: "selection" as const };
  t.policy.captured(sel);
  await Promise.resolve();
  assert.deepEqual(t.played, ["a"], "stale replies and selections never auto-play");
});

test("chime only when idle and only for agents whose rule asks for it", () => {
  const t = setup({ chime: true, sources: { cursor: { chime: false } } });
  t.policy.captured(t.reply("a", "codex"));
  t.policy.captured(t.reply("b", "cursor"));
  assert.equal(t.chimes(), 1);
  t.setStatus("playing");
  t.policy.captured(t.reply("c", "codex"));
  assert.equal(t.chimes(), 1, "no chime over speech");
});
