import assert from "node:assert/strict";
import test from "node:test";
import {
  consumeNextPageToast,
  getToastSnapshot,
  removeToast,
  subscribeToToasts,
  toast,
} from "../src/lib/toast-store.ts";

test("toast API supports every type with sensible dismissal defaults", (t) => {
  const ids = [
    toast.success("Saved"),
    toast.error("Could not save"),
    toast.warning("Review this change"),
    toast.info("Your session ends soon"),
    toast.loading("Uploading"),
  ];
  t.after(() => ids.forEach(removeToast));

  const entries = getToastSnapshot().filter((entry) => ids.includes(entry.id));
  assert.deepEqual(entries.map((entry) => entry.kind), [
    "success",
    "error",
    "warning",
    "info",
    "loading",
  ]);
  assert(entries[0].duration > 0);
  assert(entries[1].duration > entries[0].duration);
  assert.equal(entries[4].duration, 0);
});

test("stable action IDs replace duplicates and allow loading-to-result updates", (t) => {
  const id = "toast-store-action-test";
  t.after(() => removeToast(id));
  let notifications = 0;
  const unsubscribe = subscribeToToasts(() => notifications++);
  t.after(unsubscribe);

  toast.loading("Saving", { id });
  toast.error("The save failed", { id });
  toast.error("The save failed", { id });

  const matching = getToastSnapshot().filter((entry) => entry.id === id);
  assert.equal(matching.length, 1);
  assert.equal(matching[0].kind, "error");
  assert.equal(matching[0].message, "The save failed");
  assert.equal(notifications, 3);
  toast.dismiss(id);
  assert.equal(getToastSnapshot().find((entry) => entry.id === id)?.dismissed, true);
});

test("next-page toasts are one-shot and reject invalid stored content", (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  const values = new Map();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      sessionStorage: {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value),
        removeItem: (key) => values.delete(key),
      },
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  });

  assert.equal(toast.onNextPage("success", "Signed in", { id: "login-result" }), true);
  assert.deepEqual(consumeNextPageToast(), {
    kind: "success",
    message: "Signed in",
    id: "login-result",
  });
  assert.equal(consumeNextPageToast(), undefined);

  values.set("risklife:next-page-toast", JSON.stringify({ kind: "loading", message: "wait" }));
  assert.equal(consumeNextPageToast(), undefined);
});
