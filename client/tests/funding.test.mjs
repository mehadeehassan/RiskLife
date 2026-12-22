import assert from "node:assert/strict";
import test from "node:test";
import { operationSlot, readOperation, reserve, validAmount } from "../src/app/funding/operation.ts";

test("funding amount entry accepts the gateway range with at most two decimal places", () => {
  for (const value of ["10", "10.1", "125.05", "500000.00"]) assert(validAmount(value));
  for (const value of ["", "9.99", "01", "-10", "1e2", "500000.01", "15.004"])
    assert(!validAmount(value));
});

test("funding operations stay scoped to the account, preserve keys and reject changed billing or amount", async (t) => {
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
  const body = JSON.stringify({ amount: "100.00", address: "Fixture Street", phone: "01712345678" });
  const key = await reserve(slot, "100.00", body);
  assert(key);
  assert.equal(readOperation(await operationSlot("account-one")).key, key);
  assert.equal(readOperation(await operationSlot("account-two")), null);
  assert.equal(readOperation(await operationSlot("account-one", "live")), null);
  assert.equal(await reserve(slot, "100.00", body), key);
  assert.equal(await reserve(slot, "100.00", body.replace("Street", "Road")), null);
  assert.equal(await reserve(slot, "200.00", body), null);
  assert.equal(readOperation(slot).key, key);
  assert.doesNotMatch(JSON.stringify([...entries]), /account-one|Fixture Street|01712345678/);
  entries.set(slot, "broken");
  await assert.rejects(reserve(slot, "100.00", body));
  assert.equal(entries.get(slot), "broken");
});
