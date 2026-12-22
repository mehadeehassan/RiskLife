import assert from "node:assert/strict";
import test from "node:test";
import {
  validAmount, validPayerEmail, validPayerName,
} from "../src/app/funding/checkout-validation.ts";

test("funding amount entry accepts the gateway range with at most two decimal places", () => {
  for (const value of ["10", "10.1", "125.05", "500000.00"]) assert(validAmount(value));
  for (const value of ["", "9.99", "01", "-10", "1e2", "500000.01", "15.004"])
    assert(!validAmount(value));
});

test("funding identity fields accept gateway-safe names and authenticated emails", () => {
  assert(validPayerName("Verified Profile"));
  assert(!validPayerName(""));
  assert(!validPayerName("x".repeat(51)));
  assert(!validPayerName("No\u0000Control"));
  assert(validPayerEmail("member@example.invalid"));
  assert(!validPayerEmail(""));
  assert(!validPayerEmail("x".repeat(51) + "@example.invalid"));
});
