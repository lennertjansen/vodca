import assert from "node:assert/strict";
import { test } from "node:test";
import { VERSION } from "./version.ts";

test("version is semver", () => {
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
});
