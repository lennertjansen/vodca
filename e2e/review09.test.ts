import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { BIN, restoreEnv, waitFor } from "./harness.ts";

// Review 09 regressions: every case drives the compiled CLI in its own HOME and VODCA_HOME.

interface Box {
  home: string;
  vodca: string;
  env: NodeJS.ProcessEnv;
  run(args: string[], bin?: string): { code: number; stdout: string; stderr: string };
  file(rel: string): string;
}

function box(): Box {
  const home = mkdtempSync(join(tmpdir(), "vodca-r09-"));
  const vodca = join(home, "vodca-home");
  const env = { ...process.env, HOME: home, VODCA_HOME: vodca };
  return {
    home,
    vodca,
    env,
    run(args, bin = BIN) {
      const r = spawnSync(bin, args, { env, encoding: "utf8" });
      return { code: r.status ?? -1, stdout: r.stdout, stderr: r.stderr };
    },
    file: (rel) => join(home, rel),
  };
}

const JSON_CONFIGS = {
  "claude-code": ".claude/settings.json",
  codex: ".codex/hooks.json",
  cursor: ".cursor/hooks.json",
} as const;
const PLUGIN = ".config/opencode/plugins/vodca.js";

function put(path: string, text: string, mode = 0o644) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  chmodSync(path, mode);
}

for (const [agent, rel] of Object.entries(JSON_CONFIGS)) {
  test(`1: ${agent}: an edit made between install and reinstall survives uninstall`, () => {
    const b = box();
    const p = b.file(rel);
    put(p, '{"user_setting":"original"}');
    assert.equal(b.run(["hooks", "install", agent]).code, 0);
    const cfg = JSON.parse(readFileSync(p, "utf8"));
    cfg.user_setting = "EDIT MUST SURVIVE";
    writeFileSync(p, JSON.stringify(cfg));
    // Reinstall from another binary path.
    const other = join(b.home, "other", "vodca");
    mkdirSync(dirname(other));
    copyFileSync(BIN, other);
    chmodSync(other, 0o755);
    assert.equal(b.run(["hooks", "install", agent], other).code, 0);
    assert.equal(b.run(["hooks", "uninstall", agent], other).code, 0);
    const final = JSON.parse(readFileSync(p, "utf8"));
    assert.equal(final.user_setting, "EDIT MUST SURVIVE");
    assert.doesNotMatch(readFileSync(p, "utf8"), /hook /, "no vodca hook left");
  });

  test(`1: ${agent}: a config vodca created and the user then edited is kept`, () => {
    const b = box();
    const p = b.file(rel);
    assert.equal(b.run(["hooks", "install", agent]).code, 0);
    const cfg = JSON.parse(readFileSync(p, "utf8"));
    cfg.mine = true;
    writeFileSync(p, JSON.stringify(cfg));
    assert.equal(b.run(["hooks", "install", agent]).code, 0);
    assert.equal(b.run(["hooks", "uninstall", agent]).code, 0);
    assert.equal(JSON.parse(readFileSync(p, "utf8")).mine, true);
  });

  test(`5: ${agent}: upgrading a hook from before install records never brings it back`, () => {
    const b = box();
    const p = b.file(rel);
    const legacy =
      agent === "cursor"
        ? { version: 1, hooks: { afterAgentResponse: [{ command: "/old/vodca hook cursor" }] } }
        : {
            hooks: {
              Stop: [
                { hooks: [{ type: "command", command: `/old/vodca hook ${agent}`, async: true }] },
              ],
            },
          };
    put(p, JSON.stringify(legacy));
    assert.equal(b.run(["hooks", "install", agent]).code, 0);
    assert.equal(b.run(["hooks", "uninstall", agent]).code, 0);
    assert.doesNotMatch(readFileSync(p, "utf8"), /vodca/);
  });
}

test("1: a mode change after install is kept by uninstall", () => {
  const b = box();
  const p = b.file(JSON_CONFIGS.codex);
  put(p, "{}", 0o644);
  assert.equal(b.run(["hooks", "install", "codex"]).code, 0);
  chmodSync(p, 0o600);
  assert.equal(b.run(["hooks", "uninstall", "codex"]).code, 0);
  assert.equal(statSync(p).mode & 0o777, 0o600);
});

test("2: OpenCode: a foreign plugin file is never replaced", () => {
  const b = box();
  const p = b.file(PLUGIN);
  const foreign = "export default { id: 'mine', setup() {} };\n";
  put(p, foreign);
  const r = b.run(["hooks", "install", "opencode"]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /not vodca's/);
  assert.equal(readFileSync(p, "utf8"), foreign);
});

test("2: OpenCode: appended or edited code is never deleted", () => {
  const b = box();
  const p = b.file(PLUGIN);
  assert.equal(b.run(["hooks", "install", "opencode"]).code, 0);
  const edited = `${readFileSync(p, "utf8")}\nexport const MyOtherPlugin = async () => ({});\n`;
  writeFileSync(p, edited);
  const u = b.run(["hooks", "uninstall", "opencode"]);
  assert.equal(u.code, 1);
  assert.match(u.stderr, /changed since install/);
  assert.equal(readFileSync(p, "utf8"), edited);
  const i = b.run(["hooks", "install", "opencode"]);
  assert.equal(i.code, 1, "reinstall refuses too");
  assert.equal(readFileSync(p, "utf8"), edited);
});

test("4: a failed install leaves the config as it was", () => {
  const b = box();
  const p = b.file(JSON_CONFIGS.cursor);
  const original = '{ "version": 1, "hooks": {} }';
  put(p, original);
  mkdirSync(b.vodca, { recursive: true });
  writeFileSync(join(b.vodca, "installs"), "not a directory");
  const r = b.run(["hooks", "install", "cursor"]);
  assert.equal(r.code, 1);
  assert.equal(readFileSync(p, "utf8"), original);
});

test("6: existing values of the wrong type are refused, not replaced", () => {
  const b = box();
  for (const [agent, rel, text] of [
    ["codex", JSON_CONFIGS.codex, '{"hooks":{"Stop":{"command":"keep this"}}}'],
    ["claude-code", JSON_CONFIGS["claude-code"], '{"hooks":"keep this"}'],
    [
      "cursor",
      JSON_CONFIGS.cursor,
      '{"version":1,"hooks":{"afterAgentResponse":{"command":"keep"}}}',
    ],
  ] as const) {
    const p = b.file(rel);
    put(p, text);
    const r = b.run(["hooks", "install", agent]);
    assert.equal(r.code, 1, agent);
    assert.match(r.stderr, /hooks/, agent);
    assert.equal(readFileSync(p, "utf8"), text, agent);
  }
});

test("7: shell punctuation in the binary path stays one argument", async () => {
  const b = box();
  const dir = join(b.home, "bin;true;tail");
  mkdirSync(dir);
  const bin = join(dir, "vodca");
  copyFileSync(BIN, bin);
  chmodSync(bin, 0o755);
  assert.equal(b.run(["hooks", "install", "cursor"], bin).code, 0);
  const cfg = JSON.parse(readFileSync(b.file(JSON_CONFIGS.cursor), "utf8"));
  const command = cfg.hooks.afterAgentResponse[0].command as string;
  const payload = JSON.stringify({
    hook_event_name: "afterAgentResponse",
    conversation_id: "c",
    text: "Hi.",
  });
  const r = spawnSync("/bin/sh", ["-c", command], { input: payload, env: b.env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const spool = join(b.vodca, "spool");
  assert.equal(
    readdirSync(spool).filter((n) => n.endsWith(".json")).length,
    1,
    "one envelope spooled",
  );
  assert.equal(b.run(["hooks", "status", "cursor"], bin).code, 0, "still recognized as vodca's");
});

test("3: the plugin follows OpenCode 2's contract and reports a finished reply", async () => {
  const b = box();
  assert.equal(b.run(["hooks", "install", "opencode"]).code, 0);
  const mod = await import(`${pathToFileURL(b.file(PLUGIN)).href}?t=${Date.now()}`);
  assert.equal(typeof mod.default?.id, "string");
  assert.equal(typeof mod.default?.setup, "function");
  const events = [
    { type: "session.step.started", data: { sessionID: "s1", assistantMessageID: "m1" } },
    {
      type: "session.text.ended",
      data: { sessionID: "s1", assistantMessageID: "m1", ordinal: 0, text: "Looking." },
    },
    { type: "session.step.started", data: { sessionID: "s1", assistantMessageID: "m2" } },
    {
      type: "session.text.ended",
      data: { sessionID: "s1", assistantMessageID: "m2", ordinal: 1, text: "warns now." },
    },
    {
      type: "session.text.ended",
      data: { sessionID: "s1", assistantMessageID: "m2", ordinal: 0, text: "Done. The loader" },
    },
    { type: "session.execution.succeeded", data: { sessionID: "s1" } },
    {
      type: "session.text.ended",
      data: { sessionID: "s2", assistantMessageID: "x", ordinal: 0, text: "aborted" },
    },
    { type: "session.execution.interrupted", data: { sessionID: "s2", reason: "user" } },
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
  const prev = { HOME: process.env["HOME"], VODCA_HOME: process.env["VODCA_HOME"] };
  process.env["HOME"] = b.home;
  process.env["VODCA_HOME"] = b.vodca;
  try {
    const cleanup = await mod.default.setup(ctx);
    const spool = join(b.vodca, "spool");
    const files = await waitFor(async () => {
      const f = existsSync(spool) ? readdirSync(spool).filter((n) => n.endsWith(".json")) : [];
      return f.length ? f : undefined;
    });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(
      readdirSync(spool).filter((n) => n.endsWith(".json")).length,
      1,
      "interrupted turn not sent",
    );
    const env = JSON.parse(readFileSync(join(spool, files[0] as string), "utf8"));
    assert.equal(env.agent, "opencode");
    assert.equal(env.payload.text, "Done. The loader\n\nwarns now.");
    assert.equal(env.payload.session_id, "s1");
    assert.equal(env.payload.message_id, "m2");
    assert.equal(env.payload.cwd, "/Users/me/code/x");
    await cleanup?.();
    // A context that throws must never throw into OpenCode.
    const broken = await mod.default.setup({});
    await broken?.();
  } finally {
    restoreEnv("HOME", prev.HOME);
    restoreEnv("VODCA_HOME", prev.VODCA_HOME);
  }
});

/** Real loader check, only where OpenCode is installed: the plugin must be listed, not rejected. */
const opencode = [join(process.env["HOME"] ?? "", ".opencode", "bin", "opencode")].find(existsSync);
test("3: installed OpenCode loads the plugin", {
  skip: !opencode && "opencode not installed",
}, async () => {
  const b = box();
  const env = Object.fromEntries(
    Object.entries(b.env).filter(([k]) => !/^(OPENCODE_|ANTHROPIC_|OPENAI_|ELEVENLABS_)/.test(k)),
  );
  Object.assign(env, {
    XDG_CONFIG_HOME: b.file(".config"),
    XDG_DATA_HOME: b.file(".data"),
    XDG_STATE_HOME: b.file(".state"),
    XDG_CACHE_HOME: b.file(".cache"),
  });
  assert.equal(b.run(["hooks", "install", "opencode"]).code, 0);
  const port = await new Promise<number>((resolve) => {
    const s = createServer().listen(0, () => {
      const a = s.address();
      s.close(() => resolve(typeof a === "object" && a ? a.port : 0));
    });
  });
  writeFileSync(b.file(".config/opencode/service.json"), JSON.stringify({ port }));
  const run = (args: string[], ms: number) =>
    new Promise<string>((resolve) => {
      const p = spawn(opencode as string, args, { env, cwd: b.home, detached: true });
      let out = "";
      p.stdout.on("data", (c) => {
        out += c;
      });
      p.stderr.on("data", (c) => {
        out += c;
      });
      const t = setTimeout(() => process.kill(-(p.pid as number), "SIGTERM"), ms);
      p.on("close", () => {
        clearTimeout(t);
        resolve(out);
      });
    });
  try {
    await run(["--print-logs", "plugin", "list"], 30_000);
    // OpenCode's background server logs each load; a rejected plugin is followed by
    // "failed to load plugin". Wait for the load, then give a rejection time to show.
    const logFile = join(b.file(".data"), "opencode", "log", "opencode.log");
    const read = () => (existsSync(logFile) ? readFileSync(logFile, "utf8") : "");
    await waitFor(async () => /msg="loading plugin" id=\S*vodca\.js/.test(read()), 30_000);
    await new Promise((r) => setTimeout(r, 2000));
    assert.doesNotMatch(read(), /failed to load plugin|must export a default definition/, read());
  } finally {
    await run(["service", "stop"], 15_000);
    rmSync(b.home, { recursive: true, force: true });
  }
});
