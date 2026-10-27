import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { VERSION } from "./version.ts";

const root = join(import.meta.dirname, "..", "..", "..");

test("version is semver", () => {
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
});

test("CLI, packages and helper carry the same version (packaging/set-version.sh)", () => {
  const pkg = (p: string) => JSON.parse(readFileSync(join(root, p), "utf8")).version;
  assert.equal(pkg("packages/vodca/package.json"), VERSION);
  assert.equal(pkg("packages/client/package.json"), VERSION);
  const swift = readFileSync(join(root, "helper/Sources/VodcaHelper/main.swift"), "utf8");
  assert.match(swift, new RegExp(`let helperVersion = "${VERSION.replace(/\./g, "\\.")}"`));
});
