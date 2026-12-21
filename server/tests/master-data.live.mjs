import assert from "node:assert/strict";
import test from "node:test";
import { createDatabase } from "../src/db/database.ts";
import { readEnv } from "../src/config/env.ts";
import { snapshot } from "../src/modules/master-data/seed.ts";

test("provisioned Atlas data, indexes, public projections and all 64 filters", async (t) => {
  const pool = createDatabase(readEnv());
  t.after(() => pool.close());
  const db = await pool.connect();
  async function read(path = "") {
    const r = await globalThis.fetch("http://localhost:4000/api/master-data" + path);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("cache-control"), /max-age=300/);
    return r.json();
  }
  const all = await read();
  for (const [name, records] of Object.entries(snapshot())) {
    const collection = db.collection(name);
    const indexes = await collection.indexes();
    assert(indexes.some((i) => i.unique && i.key.code === 1));
    if (name === "bloodGroups") assert(indexes.some((i) => i.unique && i.key.label === 1));
    if (name === "upazilas" || name === "cityCorporations")
      assert(indexes.some((i) => i.key.districtId === 1));
    assert.equal(await collection.countDocuments(), records.length);
    // Never commit a write, even if the expected constraint is absent.
    const session = db.client.startSession();
    try {
      session.startTransaction();
      await assert.rejects(collection.insertOne({ code: records[0].code }, { session }), {
        code: 11000,
      });
    } finally {
      if (session.inTransaction()) await session.abortTransaction();
      await session.endSession();
    }
    const expected = records.map((row) => {
      const copy = { ...row };
      delete copy.sortOrder;
      return copy;
    });
    assert.deepEqual(all[name], expected);
    const path = {
      bloodGroups: "blood-groups",
      districts: "districts",
      upazilas: "upazilas",
      cityCorporations: "city-corporations",
    }[name];
    assert.deepEqual((await read("/" + path))[name], expected);
  }
  for (const { code } of all.districts) {
    const { upazilas } = await read("/upazilas?districtId=" + code);
    assert.deepEqual(
      upazilas,
      all.upazilas.filter((a) => a.districtId === code),
    );
    const { cityCorporations } = await read("/city-corporations?districtId=" + code);
    assert.deepEqual(
      cityCorporations,
      all.cityCorporations.filter((area) => area.districtId === code),
    );
  }
});
