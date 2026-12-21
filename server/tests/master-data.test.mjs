import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import express from "express";
import { snapshot, seed } from "../src/modules/master-data/seed.ts";
import { masterRouter, validArea, validGroup } from "../src/modules/master-data/master-data.ts";
import { fixtureDb } from "./master-fixture.mjs";

test("seed preserves all bilingual names, unique IDs and every parent", () => {
  const { districts, upazilas, bloodGroups, cityCorporations } = snapshot();
  assert.deepEqual(
    bloodGroups.map((g) => g.label),
    ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"],
  );
  assert.deepEqual([districts.length, upazilas.length, cityCorporations.length], [64, 495, 12]);
  for (const place of [...districts, ...upazilas, ...cityCorporations]) {
    assert.match(place.name, /[a-z]/i);
    assert.match(place.nameBn, /\p{Script=Bengali}/u);
    assert.equal(place.nameBn.trim(), place.nameBn);
  }
  assert.equal(districts.find((d) => d.code === "47").nameBn, "ঢাকা");
  assert.equal(upazilas.find((a) => a.code === "365" && a.districtId === "47").name, "Savar");
  assert.equal(upazilas.some((area) => /city corporation/i.test(area.name)), false);
  assert.equal(
    cityCorporations.find((area) => area.code === "4").name,
    "Dhaka South City Corporation",
  );
  assert(cityCorporations.every((area) => districts.some((district) => district.code === area.districtId)));
  assert.throws(() => snapshot(["B+"]));
  assert.throws(() =>
    snapshot(
      undefined,
      undefined,
      upazilas.map((a) => ({ ...a, id: a.code, bnName: a.nameBn, districtId: "0" })),
    ),
  );
});

test("rerunning the seed leaves inactive and unrelated fields alone", async () => {
  const tables = {};
  const db = {
    collection(name) {
      const rows = (tables[name] ??= []);
      return {
        createIndex() {},
        find() {
          return { toArray: () => rows };
        },
        bulkWrite(ops) {
          for (const { updateOne: op } of ops) {
            assert(op.upsert);
            const row = rows.find((r) => r.code === op.filter.code);
            if (row) Object.assign(row, op.update.$set);
            else rows.push({ ...op.update.$setOnInsert, ...op.update.$set });
          }
        },
      };
    },
  };
  await seed(db);
  const first = tables.districts[0];
  Object.assign(first, { isActive: false, note: "keep", name: "old" });
  await seed(db);
  assert.equal(first.isActive, false);
  assert.equal(first.note, "keep");
  assert.notEqual(first.name, "old");
  const before = globalThis.structuredClone(tables);
  await seed(db);
  assert.deepEqual(tables, before);
  assert.deepEqual(
    Object.values(tables).map((t) => t.length),
    [8, 64, 495, 12],
  );
});

test("master endpoints exclude inactive children and parents and deny writes", async (t) => {
  const app = express();
  app.use(masterRouter(fixtureDb));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const all = await (await globalThis.fetch(base)).json();
  const { bloodGroups, districts, upazilas, cityCorporations } = all;
  assert.deepEqual(
    [bloodGroups.length, districts.length, upazilas.length, cityCorporations.length],
    [4, 2, 1, 1],
  );
  for (const query of [
    "districtId=2",
    "districtId=0",
    "districtId=1&districtId=2",
    "districtId[$ne]=1",
    "districtId=xyz",
    "limit=1",
  ])
    assert.equal((await globalThis.fetch(base + "/upazilas?" + query)).status, 400);
  for (const method of ["POST", "PATCH", "DELETE"])
    assert.equal((await globalThis.fetch(base + "/districts", { method })).status, 404);
  assert.equal(await validArea(fixtureDb, "1", "2"), false);
  assert.equal(await validArea(fixtureDb, "2", "3"), false);
  assert.equal((await globalThis.fetch(base + "/city-corporations?districtId=1")).status, 200);
  assert.deepEqual(
    (await (await globalThis.fetch(base + "/city-corporations?districtId=1")).json())
      .cityCorporations,
    cityCorporations,
  );
  assert.equal((await globalThis.fetch(base + "/city-corporations?districtId=2")).status, 400);
  assert.equal((await globalThis.fetch(base + "/city-corporations?districtId=3")).status, 200);
  assert.deepEqual(
    (await (await globalThis.fetch(base + "/city-corporations?districtId=3")).json())
      .cityCorporations,
    [],
  );
  assert.equal((await globalThis.fetch(base + "/districts?districtId=1")).status, 400);
  assert.equal(await validGroup(fixtureDb, "A+"), "A+");
  assert.equal(await validGroup(fixtureDb, "test0"), "A+");
  assert.equal(await validGroup(fixtureDb, "A-"), null);
  assert.equal(await validGroup(fixtureDb, "off"), null);
  assert.equal(await validGroup(fixtureDb, "unknown"), null);
});
