import assert from "node:assert/strict";
import { test } from "node:test";
import { cardinal, ordinal } from "./numbers.ts";
import { profileFor, renderText } from "./render.ts";

test("cardinals and ordinals", () => {
  assert.equal(cardinal("0"), "zero");
  assert.equal(cardinal("21"), "twenty-one");
  assert.equal(cardinal("1250"), "one thousand two hundred fifty");
  assert.equal(cardinal("1000000"), "one million");
  assert.equal(
    cardinal("12345678901234567890"),
    "one two three four five six seven eight nine zero one two three four five six seven eight nine zero",
  );
  assert.equal(ordinal("1"), "first");
  assert.equal(ordinal("12"), "twelfth");
  assert.equal(ordinal("20"), "twentieth");
  assert.equal(ordinal("23"), "twenty-third");
});

test("the expand profile leaves identifiers, versions, dates, times and refs alone", () => {
  const say = (s: string) => renderText(s, { profile: "expand" });
  assert.equal(
    say("cs336 and v4 and 1.2.3 and 2026-10-15 at 7:00 for #12"),
    "cs336 and v4 and 1.2.3 and 2026-10-15 at 7:00 for #12",
  );
  assert.equal(
    say("$1 and $2.50 and $1.00"),
    "one dollar and two dollars and fifty cents and one dollar",
  );
  assert.equal(say("1 ms, 2 ms"), "one millisecond, two milliseconds");
});

test("Flash expands numbers, other models do not", () => {
  assert.equal(profileFor("eleven_flash_v2_5"), "expand");
  assert.equal(profileFor("eleven_turbo_v2_5"), "plain");
  assert.equal(profileFor("eleven_v4_turbo"), "plain");
  assert.equal(profileFor("eleven_v3"), "plain");
});
