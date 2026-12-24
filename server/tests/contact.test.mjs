import assert from "node:assert/strict";
/* global fetch */
import test from "node:test";
import { once } from "node:events";
import express from "express";
import { contactRouter } from "../src/modules/contact/contact.ts";

test("contact validation and shared-IP rate limit", async (t) => {
  const rows = [];
  const limits = new Map();
  const db = {
    collection(name) {
      if (name === "contactMessages") {
        return {
          insertOne(row) { rows.push({ _id: String(rows.length + 1), ...row }); return { insertedId: "ok" }; },
          createIndex: async () => "contact_messages_created",
        };
      }
      if (name === "rateLimits") {
        return {
          findOne(query) {
            return limits.get(query._id) ?? null;
          },
          async findOneAndUpdate(query) {
            const key = query._id;
            const now = Date.now();
            const old = limits.get(key);
            const row = {
              _id: key,
              namespace: "contact",
              count: old && old.expiresAt.getTime() > now ? old.count + 1 : 1,
              expiresAt: old && old.expiresAt.getTime() > now
                ? old.expiresAt
                : new Date(now + 60_000),
            };
            limits.set(key, row);
            return row;
          },
          deleteOne(query) { limits.delete(query._id); return { deletedCount: 1 }; },
          deleteMany(query) {
            for (const key of [...limits.keys()])
              if (limits.get(key).namespace === query.namespace) limits.delete(key);
            return { deletedCount: 0 };
          },
        };
      }
      throw new Error(`Unexpected collection ${name}`);
    },
  };
  const app = express();
  app.use("/api/contact", contactRouter(db));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api/contact`;
  const post = (body) => fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const invalid = await post({ name: "", email: "bad", message: "" });
  assert.equal(invalid.status, 422);
  assert(invalid.json);
  assert.equal((await post({ name: "A", email: "a@example.com", message: "Hi", extra: true })).status, 400);
  assert.equal((await post({ name: "A".repeat(101), email: "a@example.com", message: "Hi" })).status, 422);
  assert.equal((await post({ name: "A", email: "bad", message: "Hi" })).status, 422);
  limits.clear();
  for (let i = 0; i < 5; i++) {
    const response = await post({ name: "Risk Life", email: "hello@example.com", message: `Hello ${i}` });
    assert.equal(response.status, 201);
  }
  const limited = await post({ name: "Risk Life", email: "hello@example.com", message: "Too many" });
  assert.equal(limited.status, 429);
  assert.equal(rows.length, 5);
});
