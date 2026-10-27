import assert from "node:assert/strict";
import { test } from "node:test";
import type { Item } from "vodca-client";
import { silentLogger } from "../platform/log.ts";
import { ConfigSchema } from "./config.ts";
import { Policy, ruleFor, STALE_MS } from "./policy.ts";

/** A fake controller: busy while something plays; ids starting "empty" have nothing to say. */
function setup(capture: object, limits: object = {}) {
  const config = ConfigSchema.parse({ capture, limits });
  let playing: string | null = null;
  let chars = 0;
  const items = new Map<string, Item>();
  const played: string[] = [];
  let chimes = 0;
  const policy = new Policy({
    config: () => config,
    log: silentLogger,
    idle: () => playing === null,
    charsToday: () => chars,
    getItem: (id) => items.get(id),
    playIfIdle: async (item) => {
      if (playing) return "busy";
      if (item.id.startsWith("empty")) return "empty";
      played.push(item.id);
      playing = item.id;
      return "started";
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
    /** The user starts something by hand. */
    userPlays: (id: string) => {
      playing = id;
    },
    /** The current item plays to its end. */
    finish: () => {
      playing = null;
      return policy.finished();
    },
    stop: () => {
      playing = null;
      policy.clear();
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

test("captures decide in order: one plays, the rest queue, a natural end advances", async () => {
  const t = setup({ auto_play: true });
  await Promise.all([
    t.policy.captured(t.reply("a")),
    t.policy.captured(t.reply("b")),
    t.policy.captured(t.reply("c")),
  ]);
  assert.deepEqual(t.played, ["a"]);
  assert.deepEqual(t.policy.queued(), ["b", "c"]);
  await t.finish();
  assert.deepEqual(t.played, ["a", "b"]);
  t.stop();
  await t.policy.finished();
  assert.deepEqual(t.played, ["a", "b"], "stop cleared the queue");
});

test("review 10/1: a busy controller (manual play starting) queues the reply, never replaces", async () => {
  const t = setup({ auto_play: true });
  t.userPlays("user");
  await t.policy.captured(t.reply("a"));
  assert.deepEqual(t.played, []);
  assert.deepEqual(t.policy.queued(), ["a"]);
});

test("review 10/2: only finished() advances; nothing else does", async () => {
  const t = setup({ auto_play: true });
  await t.policy.captured(t.reply("a"));
  await t.policy.captured(t.reply("b"));
  // A seek past the end or a stop never calls finished(): the queue stays.
  assert.deepEqual(t.policy.queued(), ["b"]);
  // The user started something else before the end: b keeps its place for the next natural end.
  t.userPlays("user");
  await t.policy.finished();
  assert.deepEqual(t.policy.queued(), ["b"]);
  await t.finish();
  assert.deepEqual(t.played, ["a", "b"]);
});

test("the queue keeps capture order even when replies are picked up out of order", async () => {
  const t = setup({ auto_play: true });
  await t.policy.captured(t.reply("01A"));
  for (const id of ["01D", "01B", "01C"]) await t.policy.captured(t.reply(id));
  assert.deepEqual(t.policy.queued(), ["01B", "01C", "01D"]);
});

test("review 10/3: queued items with nothing to say are skipped", async () => {
  const t = setup({ auto_play: true });
  await t.policy.captured(t.reply("a"));
  for (const id of ["empty1", "empty2", "empty3", "z"]) await t.policy.captured(t.reply(id));
  assert.deepEqual(t.policy.queued(), ["empty1", "empty2", "empty3", "z"]);
  await t.finish();
  assert.deepEqual(t.played, ["a", "z"]);
  assert.deepEqual(t.policy.queued(), []);
});

test("queue cap, daily budget, stale captures, selections and deleted items", async () => {
  const t = setup({ auto_play: true }, { max_queue: 1, daily_char_budget: 100 });
  await t.policy.captured(t.reply("a"));
  await t.policy.captured(t.reply("b"));
  await t.policy.captured(t.reply("c"));
  assert.deepEqual(t.policy.queued(), ["b"], "c is past the cap");
  t.items.delete("b");
  await t.finish();
  assert.deepEqual(t.played, ["a"], "a deleted queued item is skipped");
  t.setChars(100);
  await t.policy.captured(t.reply("d"));
  assert.deepEqual(t.played, ["a"], "budget spent: no auto-play");
  t.setChars(0);
  await t.policy.captured(t.reply("old", "claude-code", new Date(Date.now() - STALE_MS - 1000)));
  await t.policy.captured({ ...t.reply("sel"), kind: "selection" });
  assert.deepEqual(t.played, ["a"], "stale replies and selections never auto-play");
});

test("chime only when idle and only for agents whose rule asks for it", async () => {
  const t = setup({ chime: true, sources: { cursor: { chime: false } } });
  await t.policy.captured(t.reply("a", "codex"));
  await t.policy.captured(t.reply("b", "cursor"));
  assert.equal(t.chimes(), 1);
  t.userPlays("x");
  await t.policy.captured(t.reply("c", "codex"));
  assert.equal(t.chimes(), 1, "no chime over speech");
});
