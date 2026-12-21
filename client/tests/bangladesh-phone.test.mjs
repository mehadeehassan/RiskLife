import assert from "node:assert/strict";
import test from "node:test";
import { normalizeBangladeshPhone } from "../src/lib/bangladesh-phone.ts";

test("normalizes Bangladesh mobile numbers to the local 01XXXXXXXXX form", () => {
  for (const input of [
    "01712345678",
    "+8801712345678",
    "+880 1712345678",
    "8801712345678",
    "017-1234-5678",
    "(017) 1234 5678",
  ])
    assert.equal(normalizeBangladeshPhone(input), "01712345678");
});

test("rejects invalid prefixes, incomplete numbers and unsupported country codes", () => {
  for (const input of [
    "",
    "01212345678",
    "0171234567",
    "017123\n45678",
    "8801212345678",
    "+12025550123",
  ])
    assert.equal(normalizeBangladeshPhone(input), null);
});
