import assert from "node:assert/strict";
import test from "node:test";
import {
  activateOperation, operationSlot, readOperation, readOperations, reserve,
  validAmount, validPayerEmail, validPayerName,
} from "../src/app/funding/operation.ts";

function installStorage(t) {
  const originals = {
    localStorage: Object.getOwnPropertyDescriptor(globalThis, "localStorage"),
    sessionStorage: Object.getOwnPropertyDescriptor(globalThis, "sessionStorage"),
  };
  const local = new Map();
  const session = new Map();
  const storage = (entries) => ({
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: (key) => entries.delete(key),
  });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage(local) });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: storage(session) });
  t.after(() => {
    for (const [key, descriptor] of Object.entries(originals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return { local, session };
}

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

test("funding operations reuse matching attempts and retain independent changed-detail attempts", async (t) => {
  const { local: entries } = installStorage(t);
  const slot = await operationSlot("account-one");
  const body = JSON.stringify({
    amount: "100.00", currency: "BDT", phone: "01712345678", name: "Original Name",
  });
  const key = await reserve(slot, "100.00", body);
  assert(key);
  assert.equal(readOperation(await operationSlot("account-one")).key, key);
  assert.equal(readOperation(await operationSlot("account-two")), null);
  assert.equal(readOperation(await operationSlot("account-one", "live")), null);
  assert.equal(await reserve(slot, "100.00", body, key), key);
  assert.equal(await reserve(slot, "100.00", body.replace("100.00", "100.01"), key), null);

  const changedAttempts = [
    ["100.01", body.replace("100.00", "100.01")],
    ["100.00", body.replace("01712345678", "01812345678")],
    ["100.00", body.replace("Original Name", "Updated Name")],
    ["100.00", body.replace("100.00", "100.00")],
  ];
  const newKeys = [];
  for (const [amount, changedBody] of changedAttempts) {
    const newKey = await reserve(slot, amount, changedBody);
    assert(newKey);
    assert.notEqual(newKey, key);
    newKeys.push(newKey);
  }
  assert.equal(new Set(newKeys).size, newKeys.length);
  assert.equal(readOperations(slot).length, 1 + changedAttempts.length);
  assert.equal(readOperation(slot).key, newKeys.at(-1));
  activateOperation(slot, key);
  assert.equal(readOperation(slot).key, key);
  assert.equal(readOperation(slot, newKeys[0]).key, newKeys[0]);
  assert.doesNotMatch(JSON.stringify([...entries]), /account-one|01712345678/);
  assert.doesNotMatch(JSON.stringify([...entries]), /Original Name|Updated Name/);
  const priorIdentical = readOperation(slot).key;
  const identicalIntent = await reserve(slot, "100.00", body, undefined, true);
  assert.notEqual(identicalIntent, priorIdentical);
  assert.equal(readOperations(slot).length, 1 + changedAttempts.length + 1);
  entries.set(slot, "broken");
  await assert.rejects(reserve(slot, "100.00", body));
  assert.equal(entries.get(slot), "broken");
});

test("legacy single-attempt storage migrates without losing its retry key", async (t) => {
  const { local, session } = installStorage(t);
  const slot = await operationSlot("legacy-account");
  const key = "12345678-1234-1234-1234-123456789012";
  const fingerprint = "a".repeat(64);
  session.set(slot, JSON.stringify({ key, amount: "100.00", fingerprint }));
  assert.equal(readOperation(slot).key, key);
  const migrated = JSON.parse(local.get(slot));
  assert.equal(migrated.version, 2);
  assert.equal(migrated.activeKey, key);
  assert.deepEqual(migrated.operations.map((operation) => operation.key), [key]);
  assert.equal(session.has(slot), false);
});

test("concurrent tabs reuse one implicit submission but explicit new attempts stay distinct", async (t) => {
  const { local } = installStorage(t);
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  let queue = Promise.resolve();
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { locks: { request: (_name, callback) => {
      const result = queue.then(() => callback({}));
      queue = result.then(() => undefined, () => undefined);
      return result;
    } } },
  });
  t.after(() => {
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
  });
  const slot = await operationSlot("multi-tab-account");
  const body = JSON.stringify({ amount: "500.00", currency: "BDT", phone: "01712345678", name: "Member" });
  const [first, second] = await Promise.all([
    reserve(slot, "500.00", body),
    reserve(slot, "500.00", body),
  ]);
  assert.equal(first, second);
  assert.equal(readOperations(slot).length, 1);
  const explicit = await reserve(slot, "500.00", body, undefined, true);
  assert.notEqual(explicit, first);
  assert.equal(readOperations(slot).length, 2);
  assert.equal(local.size, 1);
});
