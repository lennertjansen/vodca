import assert from "node:assert/strict";
import { test } from "node:test";
import { REDACTED, redactText } from "./redact.ts";
import { renderText } from "./render.ts";

test("known key shapes are redacted, near misses are not", () => {
  for (const key of [
    "sk-ant-api03-Zq8xW2vN5bT7yK1mR4pL9sD3fG6hJ0cV",
    "sk-proj-9Qx2Lm7Vb4Nc1Zt8Rw5Ys3Kd6Hf0Jg",
    "sk_live_4eC39HqLyjWDarjtT1zdp7dc",
    "ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8",
    "AKIAIOSFODNN7EXAMPLE",
    "xoxb-1234567890-abcdefghij",
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N",
  ])
    assert.equal(redactText(`a ${key}.`), `a ${REDACTED}.`, key);
  for (const text of ["sk-learn", "task-runner", "ghp_short", "AKIA123"])
    assert.equal(redactText(text), text, text);
});

test("a key inside inline code is redacted before identifier splitting can break it up", () => {
  assert.equal(
    renderText("Use `sk-ant-api03-Zq8xW2vN5bT7yK1mR4pL9sD3fG6hJ0cV` now."),
    `Use ${REDACTED} now.`,
  );
});

test("a private key block is redacted when code is read", () => {
  const src =
    "```\n-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----\n```";
  assert.equal(renderText(src, { codeBlocks: "read" }), REDACTED);
});
