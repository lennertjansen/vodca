import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import type { ItemSummary } from "vodca-client";
import { fixture, type Harness, restoreEnv, startDaemon, waitFor } from "./harness.ts";

// M5 exit check: per agent, a recorded payload through the installed hook becomes an inbox item,
// and uninstall restores the agent's config byte for byte.

let h: Harness;
let home: string;
before(async () => {
  home = mkdtempSync(join(tmpdir(), "vodca-agents-home-"));
  h = await startDaemon({ HOME: home });
});
after(async () => {
  await h.stop();
  rmSync(home, { recursive: true });
});

const CONFIGS = {
  "claude-code": ".claude/settings.json",
  codex: ".codex/hooks.json",
  cursor: ".cursor/hooks.json",
  opencode: ".config/opencode/plugins/vodca.js",
} as const;

/** Odd formatting and foreign entries that must survive install + uninstall untouched. */
const EXISTING: Partial<Record<keyof typeof CONFIGS, string>> = {
  "claude-code":
    '{"theme":"dark",\n  "hooks":{"Stop":[{"hooks":[{"type":"command","command":"say done"}]}]}}',
  codex:
    '{\n\t"hooks": {"PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": "./check"}]}]}\n}\n',
  cursor: '{ "version": 1, "hooks": { "afterFileEdit": [ { "command": "./hooks/format.sh" } ] } }',
};

const env = () => ({ ...process.env, HOME: home, VODCA_HOME: h.home });

async function inboxFor(agent: string): Promise<ItemSummary | undefined> {
  const c = await h.client();
  try {
    const items = (await c.request("inbox.list", { limit: 50 })) as ItemSummary[];
    return items.find((i) => i.agent === agent);
  } finally {
    c.close();
  }
}

for (const [agent, payload] of [
  ["claude-code", "hooks/claude-code/stop-ghostty.json"],
  ["codex", "hooks/codex/stop.json"],
  ["cursor", "hooks/cursor/after-agent-response.json"],
] as const) {
  test(`${agent}: the installed hook command captures a reply, uninstall restores the config`, async () => {
    const path = join(home, CONFIGS[agent]);
    const existing = EXISTING[agent];
    if (existing) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, existing);
    }
    assert.equal(h.run(["hooks", "install", agent]).code, 0);
    const cfg = readFileSync(path, "utf8");
    const command =
      agent === "cursor"
        ? JSON.parse(cfg).hooks.afterAgentResponse.at(-1).command
        : JSON.parse(cfg).hooks.Stop.at(-1).hooks[0].command;
    assert.match(command, new RegExp(`hook ${agent}$`));

    // Run it the way the agent does: through a shell, payload on stdin.
    const r = spawnSync("/bin/sh", ["-c", command], {
      input: fixture(payload),
      env: env(),
      encoding: "utf8",
    });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "", "hooks print nothing");
    const item = await waitFor(() => inboxFor(agent));
    assert.equal(item.kind, "reply");

    assert.equal(h.run(["hooks", "uninstall", agent]).code, 0);
    if (existing) assert.equal(readFileSync(path, "utf8"), existing);
    else assert.equal(existsSync(path), false);
  });
}

test("opencode: the generated plugin hands a finished reply to the hook, uninstall removes it", async () => {
  const path = join(home, CONFIGS.opencode);
  assert.equal(h.run(["hooks", "install", "opencode"]).code, 0);
  // Load the plugin as OpenCode would, with a client that answers like the SDK.
  const prevHome = process.env["HOME"];
  const prevVodca = process.env["VODCA_HOME"];
  process.env["HOME"] = home;
  process.env["VODCA_HOME"] = h.home;
  try {
    const mod = await import(`${pathToFileURL(path).href}?t=${Date.now()}`);
    // Drive the plugin as OpenCode 2 does: a context with the session event stream.
    const events = [
      {
        type: "session.text.ended",
        data: {
          sessionID: "ses_1",
          assistantMessageID: "m2",
          ordinal: 0,
          text: "Done. The loader warns now.",
        },
      },
      { type: "session.execution.succeeded", data: { sessionID: "ses_1" } },
    ];
    const ctx = {
      location: { directory: "/Users/me/code/x" },
      event: {
        subscribe: () => ({
          async *[Symbol.asyncIterator]() {
            for (const e of events) yield e;
          },
        }),
      },
    };
    const cleanup = await mod.default.setup(ctx);
    // The hook inherits this environment when it spawns: keep it until the reply has landed.
    const item = await waitFor(() => inboxFor("opencode"));
    assert.equal(item.preview, "Done. The loader warns now.");
    await cleanup?.();
  } finally {
    restoreEnv("HOME", prevHome);
    restoreEnv("VODCA_HOME", prevVodca);
  }
  assert.equal(h.run(["hooks", "uninstall", "opencode"]).code, 0);
  assert.equal(existsSync(path), false);
  assert.equal(existsSync(join(home, ".config")), false, "directories vodca created are gone");
});

test("hooks status lists every agent", () => {
  const r = h.run(["hooks", "status"]);
  assert.equal(r.code, 0);
  for (const a of Object.keys(CONFIGS)) assert.match(r.stdout, new RegExp(`^${a}\\s`, "m"));
});
