import assert from "node:assert/strict";
import test from "node:test";
import {
  operationSlot, readOperation, reserve, validAmount, validPayerEmail, validPayerName,
} from "../src/app/funding/operation.ts";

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

test("funding operations stay account-scoped and preserve keys for identical minimal form payloads", async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const entries = new Map();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => entries.set(key, value),
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else delete globalThis.sessionStorage;
  });
  const slot = await operationSlot("account-one");
  const body = JSON.stringify({ amount: "100.00", currency: "BDT", phone: "01712345678" });
  const key = await reserve(slot, "100.00", body);
  assert(key);
  assert.equal(readOperation(await operationSlot("account-one")).key, key);
  assert.equal(readOperation(await operationSlot("account-two")), null);
  assert.equal(readOperation(await operationSlot("account-one", "live")), null);
  assert.equal(await reserve(slot, "100.00", body), key);
  assert.equal(await reserve(slot, "100.00", body.replace("100.00", "100.01")), null);
  assert.equal(await reserve(slot, "200.00", body), null);
  assert.equal(readOperation(slot).key, key);
  assert.doesNotMatch(JSON.stringify([...entries]), /account-one|01712345678/);
  entries.set(slot, "broken");
  await assert.rejects(reserve(slot, "100.00", body));
  assert.equal(entries.get(slot), "broken");
});
