import { fixtureDb } from "./master-fixture.mjs";
/* global fetch */
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import { featuredRouter } from "../src/modules/requests/featured.ts";

test("public feed fixes visibility, sort, limit and projection and cannot be overridden", async (t) => {
  const rows = [];
  const db = {
    collection(name) {
      if (name !== "donationRequests") return fixtureDb.collection(name);
      return {
        find(filter, { projection }) {
          assert.deepEqual(filter, { visibility: "public", status: "pending", deletedAt: null });
          assert.deepEqual(projection, {
            _id: 0,
            bloodGroup: 1,
            districtId: 1,
            locationType: 1,
            upazilaId: 1,
            cityCorporationId: 1,
            neededAt: 1,
            hospital: 1,
            publicDescription: 1,
          });
          const results = rows.filter((row) =>
            Object.entries(filter).every(([key, value]) => row[key] === value),
          );
          return {
            sort(order) {
              assert.deepEqual(order, { createdAt: -1, _id: -1 });
              results.sort((a, b) => b.createdAt - a.createdAt);
              return this;
            },
            limit(count) {
              assert.equal(count, 6);
              return { toArray: () => results.slice(0, count) };
            },
          };
        },
      };
    },
  };
  const app = express();
  app.use(featuredRouter(db));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port + "/featured";
  assert.deepEqual(await (await fetch(url)).json(), { items: [] });
  assert.equal((await fetch(url + "?status=done&limit=20")).status, 400);
  const base = {
    status: "pending",
    visibility: "public",
    deletedAt: null,
    neededAt: new Date(),
    bloodGroup: "A+",
    districtId: "1",
    locationType: "upazila",
    upazilaId: "1",
    cityCorporationId: null,
    message: "private",
    email: "secret",
    _id: "secret",
    requesterId: "secret",
    phone: "secret",
    contactNumber: "01712345678",
  };
  for (let i = 0; i < 8; i++)
    rows.push({
      ...base,
      createdAt: i,
      hospital: "Hospital " + i,
      publicDescription: "contact@example.invalid",
    });
  for (const extra of [
    { visibility: "private" },
    { visibility: undefined },
    { deletedAt: new Date() },
    { status: "done" },
    { status: "inprogress" },
    { status: "canceled" },
  ])
    rows.push({ ...base, createdAt: 9, ...extra });
  const { items } = await (await fetch(url)).json();
  assert.deepEqual(
    items,
    [7, 6, 5, 4, 3, 2].map((i) => ({
      bloodGroup: "A+",
      districtId: "1",
      locationType: "upazila",
      upazilaId: "1",
      cityCorporationId: null,
      hospital: "Hospital " + i,
      neededAt: base.neededAt.toISOString(),
    })),
  );
  assert(items.every((item) => !Object.hasOwn(item, "contactNumber")));
});
