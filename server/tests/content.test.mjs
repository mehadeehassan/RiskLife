/* global fetch */
import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import express from "express";
import { contentRouter } from "../src/modules/content/content.ts";

test("homepage content is public to read and admin-only to publish", async (t) => {
  let row = null;
  const db = {
    collection(name) {
      assert.equal(name, "siteContent");
      return {
        findOne: async (filter) => {
          assert.equal(filter._id, "home-feature");
          return row;
        },
        updateOne: async (filter, update, options) => {
          assert.equal(filter._id, "home-feature");
          assert.equal(options.upsert, !row);
          const next = {
            _id: "home-feature",
            ...update.$set,
            ...update.$setOnInsert,
          };
          delete next.updatedAt;
          row = {
            _id: "home-feature",
            title: next.title,
            body: next.body,
            version: next.version,
          };
          return row
            ? { acknowledged: true, modifiedCount: 1, upsertedCount: 1 }
            : { acknowledged: true, modifiedCount: 0, upsertedCount: 0 };
        },
      };
    },
  };
  const guard = (req, res, next) => {
    if (req.headers.authorization === "admin") {
      req.actor = { id: "507f1f77bcf86cd799439011", role: "admin", status: "active" };
      return next();
    }
    if (req.headers.authorization === "volunteer") {
      req.actor = { id: "507f1f77bcf86cd799439012", role: "volunteer", status: "active" };
      return next();
    }
    return res.sendStatus(401);
  };
  const app = express();
  app.use("/api/content", contentRouter(db, guard));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api/content/home`;

  const initial = await fetch(base);
  assert.equal(initial.status, 200);
  assert.deepEqual(await initial.json(), {
    title: "Featured donation requests",
    body: "Find a public request from someone in the community.",
    version: 0,
  });
  assert.equal((await fetch(base, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Help a neighbor", body: "Current public requests.", version: 0 }),
  })).status, 401);
  assert.equal((await fetch(base, {
    method: "PUT",
    headers: {
      authorization: "volunteer",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ title: "Help", body: "Body", version: 0 }),
  })).status, 403);

  const published = await fetch(base, {
    method: "PUT",
    headers: {
      authorization: "admin",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      title: "Help a neighbor",
      body: "Current public requests.",
      version: 0,
    }),
  });
  assert.equal(published.status, 200);
  assert.deepEqual(await published.json(), {
    title: "Help a neighbor",
    body: "Current public requests.",
    version: 1,
  });

  const stale = await fetch(base, {
    method: "PUT",
    headers: {
      authorization: "admin",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      title: "Stale title",
      body: "Stale body",
      version: 0,
    }),
  });
  assert.equal(stale.status, 409);
});
