import assert from "node:assert/strict";
import test from "node:test";
import {
  accountActionConfirmation,
  accountListView,
  promotionOptions,
  userRowActions,
} from "../src/lib/admin-users.ts";

const user = {
  id: "507f1f77bcf86cd799439011",
  name: "Test Member",
  email: "member@example.invalid",
  image: null,
  role: "donor",
  status: "active",
};

test("account list states distinguish loading, error, empty and populated results", () => {
  assert.equal(accountListView(true, "", undefined), "loading");
  assert.equal(accountListView(false, "service unavailable", undefined), "error");
  assert.equal(accountListView(false, "", []), "empty");
  assert.equal(accountListView(false, "", [user]), "results");
});

test("promotion choices allow only active upward transitions", () => {
  assert.deepEqual(promotionOptions(user), ["volunteer", "admin"]);
  assert.deepEqual(promotionOptions({ role: "volunteer", status: "active" }), ["admin"]);
  assert.deepEqual(promotionOptions({ role: "admin", status: "active" }), []);
  assert.deepEqual(promotionOptions({ role: "donor", status: "blocked" }), []);
});

test("row actions are direct, state-specific, and hidden for the acting admin", () => {
  const labels = (account, isSelf = false) =>
    userRowActions(account, isSelf).map((action) => action.label);

  assert.deepEqual(labels(user), ["Make Volunteer", "Make Admin", "Block"]);
  assert.deepEqual(labels({ ...user, role: "volunteer" }), ["Make Admin", "Block"]);
  assert.deepEqual(labels({ ...user, role: "admin" }), ["Block"]);
  assert.deepEqual(labels({ ...user, status: "blocked" }), ["Unblock"]);
  assert.deepEqual(labels({ ...user, role: "admin", status: "blocked" }), ["Unblock"]);
  assert.deepEqual(labels(user, true), []);
});

test("account change confirmations explain privilege and session effects", () => {
  assert.match(
    accountActionConfirmation({ kind: "role", user, role: "admin" }),
    /additional permissions/,
  );
  assert.match(
    accountActionConfirmation({ kind: "status", user, status: "blocked" }),
    /sessions will be revoked/,
  );
  assert.match(
    accountActionConfirmation({ kind: "status", user, status: "active" }),
    /sign in again/,
  );
});
