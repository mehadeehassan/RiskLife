/* global URL */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  accountActionConfirmation,
  accountListView,
  roleBadgePresentation,
  statusBadgePresentation,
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

test("all six distinct active role transitions are offered and current roles are excluded", () => {
  const transitions = [
    ["donor", "volunteer", "UsersRound"],
    ["donor", "admin", "ShieldCheck"],
    ["volunteer", "donor", "HeartHandshake"],
    ["volunteer", "admin", "ShieldCheck"],
    ["admin", "donor", "HeartHandshake"],
    ["admin", "volunteer", "UsersRound"],
  ];

  for (const [current, next, icon] of transitions) {
    const actions = userRowActions({ ...user, role: current }, false, 3);
    const action = actions.find((candidate) => candidate.kind === "role" && candidate.role === next);
    assert.ok(action, `${current} to ${next}`);
    assert.equal(action.icon, icon);
    const color = next === "donor" ? "sky" : next === "volunteer" ? "violet" : "amber";
    assert.ok(action.className.includes(color));
    assert.equal(actions.some((candidate) => candidate.kind === "role" && candidate.role === current), false);
  }
});

test("blocked, self-target, and last-active-admin actions are suppressed", () => {
  const labels = (account, isSelf = false, activeAdminCount = 2) =>
    userRowActions(account, isSelf, activeAdminCount).map((action) => action.label);

  assert.deepEqual(labels({ ...user, role: "donor", status: "blocked" }), ["Unblock"]);
  assert.deepEqual(labels({ ...user, role: "admin" }, false, 1), []);
  assert.deepEqual(labels({ ...user, role: "admin" }, true, 3), []);
  assert.deepEqual(labels({ ...user, status: "blocked" }, true, 3), []);
  assert.deepEqual(labels({ ...user, role: "admin" }, false, 2), ["Make Donor", "Make Volunteer", "Block"]);
  const activeActions = userRowActions(user, false, 2);
  const blockedActions = userRowActions({ ...user, status: "blocked" }, false, 2);
  assert.equal(activeActions.find((action) => action.label === "Block")?.icon, "Ban");
  assert.equal(blockedActions[0].icon, "UserRoundCheck");
});

test("role and status badges use distinct readable color treatments", () => {
  assert.deepEqual(roleBadgePresentation("donor"), {
    label: "Donor",
    className: "border border-sky-200 bg-sky-50 text-sky-900",
  });
  assert.deepEqual(roleBadgePresentation("volunteer"), {
    label: "Volunteer",
    className: "border border-violet-200 bg-violet-50 text-violet-900",
  });
  assert.deepEqual(roleBadgePresentation("admin"), {
    label: "Admin",
    className: "border border-amber-200 bg-amber-50 text-amber-950",
  });
  assert.deepEqual(statusBadgePresentation("active"), {
    label: "Active",
    className: "border border-emerald-200 bg-emerald-50 text-emerald-900",
  });
  assert.deepEqual(statusBadgePresentation("blocked"), {
    label: "Blocked",
    className: "border border-rose-200 bg-rose-50 text-rose-900",
  });
});

test("row actions render as accessible buttons without action or status selects", async () => {
  const component = await readFile(
    new URL("../src/app/dashboard/all-users/user-management.tsx", import.meta.url),
    "utf8",
  );
  const start = component.indexOf("function renderActions");
  const end = component.indexOf("const totalPages", start);
  assert.ok(start >= 0 && end > start);
  const actionRenderer = component.slice(start, end);

  assert.match(actionRenderer, /<Button/);
  assert.match(actionRenderer, /title=/);
  assert.match(actionRenderer, /aria-label=/);
  assert.match(actionRenderer, /rowActionIcons\[action\.icon\]/);
  assert.doesNotMatch(actionRenderer, /NativeSelect|<select\b/i);
  assert.doesNotMatch(component, /NativeSelect|<select\b/i);
  assert.match(component, /role="group"/);
  assert.match(component, /AccountStatusBadge user=\{user\}/);
  assert.match(component, /RoleBadge user=\{user\}/);
  assert.match(component, /index % 2 === 0/);
  assert.match(component, /hover:bg-blush\/40/);
});

test("account change confirmations explain privilege and session effects", () => {
  assert.match(
    accountActionConfirmation({ kind: "role", user, role: "donor" }),
    /updates the account's permissions/,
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
