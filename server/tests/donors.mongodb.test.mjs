/* global fetch, URLSearchParams */
import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import express from "express";
import { MongoClient, ObjectId } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";
import { errorHandler } from "../src/middleware/error-handler.ts";
import { donorsRouter, ensureDonorSearchIndex } from "../src/modules/uploads/users/donors.ts";

const databaseName = "risklife_donor_search_test";

function syntheticUser({
  id,
  name,
  bloodGroup = "A+",
  districtId = "1",
  upazilaId = "11",
  role = "donor",
  status = "active",
}) {
  return {
    _id: new ObjectId(id.toString(16).padStart(24, "0")),
    name,
    image: `https://images.example.invalid/donors/${id}.webp`,
    bloodGroup,
    districtId,
    upazilaId,
    role,
    status,
    email: `private-${id}@example.invalid`,
    phoneNumber: "01700000000",
    password: "synthetic-password",
    account: { providerId: "private-provider" },
    privateNotes: "must not be returned",
  };
}

async function closeServer(server) {
  if (!server) return;
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

test("donor search uses MongoDB Native Driver against a disposable in-memory server", async () => {
  const mongod = await MongoMemoryServer.create({
    instance: { ip: "127.0.0.1", dbName: databaseName },
  });
  let client;
  let server;

  try {
    const uri = mongod.getUri(databaseName);
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/risklife_donor_search_test(?:\?|$)/);

    client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
    await client.connect();
    const db = client.db(databaseName);

    await Promise.all([
      db.collection("bloodGroups").insertMany([
        { code: "A_POSITIVE", label: "A+", isActive: true },
        { code: "B_POSITIVE", label: "B+", isActive: true },
        { code: "O_POSITIVE", label: "O+", isActive: false },
      ]),
      db.collection("districts").insertMany([
        { code: "1", isActive: true },
        { code: "2", isActive: true },
        { code: "3", isActive: false },
      ]),
      db.collection("upazilas").insertMany([
        { code: "11", districtId: "1", isActive: true },
        { code: "12", districtId: "1", isActive: true },
        { code: "22", districtId: "2", isActive: true },
        { code: "33", districtId: "1", isActive: false },
      ]),
    ]);

    const matchingUsers = Array.from({ length: 8 }, (_, index) =>
      syntheticUser({
        id: index + 1,
        name: index < 4 ? "Amina Donor" : `Donor ${index + 1}`,
      }),
    );
    await db.collection("user").insertMany([
      ...matchingUsers,
      syntheticUser({
        id: 20,
        name: "Other blood group",
        bloodGroup: "B+",
      }),
      syntheticUser({
        id: 21,
        name: "Other district",
        districtId: "2",
        upazilaId: "22",
      }),
      syntheticUser({
        id: 22,
        name: "Other upazila",
        upazilaId: "12",
      }),
      syntheticUser({ id: 23, name: "Blocked donor", status: "blocked" }),
      syntheticUser({ id: 24, name: "Volunteer", role: "volunteer" }),
      syntheticUser({ id: 25, name: "Admin", role: "admin" }),
    ]);
    await ensureDonorSearchIndex(db);

    const app = express();
    app.use("/api/donors", donorsRouter(db));
    app.use(errorHandler);
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const baseUrl = `http://127.0.0.1:${server.address().port}/api/donors`;

    async function search({
      bloodGroup = "A+",
      districtId = "1",
      upazilaId = "11",
      page,
      pageSize,
    } = {}) {
      const params = new URLSearchParams({ bloodGroup, districtId, upazilaId });
      if (page !== undefined) params.set("page", String(page));
      if (pageSize !== undefined) params.set("pageSize", String(pageSize));
      return fetch(`${baseUrl}?${params}`);
    }

    const firstPage = await search({ page: 1, pageSize: 3 });
    assert.equal(firstPage.status, 200);
    assert.equal(firstPage.headers.get("cache-control"), "no-store");
    const firstBody = await firstPage.json();
    assert.equal(firstBody.total, 8);
    assert.equal(firstBody.page, 1);
    assert.equal(firstBody.pageSize, 3);
    assert.deepEqual(firstBody.items.map(({ name }) => name), [
      "Amina Donor",
      "Amina Donor",
      "Amina Donor",
    ]);

    const secondBody = await (await search({ page: 2, pageSize: 3 })).json();
    const thirdBody = await (await search({ page: 3, pageSize: 3 })).json();
    assert.equal(secondBody.total, 8);
    assert.equal(thirdBody.total, 8);
    assert.deepEqual(
      [firstBody.items.length, secondBody.items.length, thirdBody.items.length],
      [3, 3, 2],
    );

    const expectedOrder = [...matchingUsers].sort(
      (left, right) =>
        left.name.localeCompare(right.name) ||
        left._id.toHexString().localeCompare(right._id.toHexString()),
    );
    const returnedImages = [
      ...firstBody.items,
      ...secondBody.items,
      ...thirdBody.items,
    ].map(({ image }) => image);
    assert.deepEqual(
      returnedImages,
      expectedOrder.map(({ image }) => image),
    );
    assert.equal(new Set(returnedImages).size, matchingUsers.length);
    assert.deepEqual(
      await (await search({ page: 2, pageSize: 3 })).json(),
      secondBody,
    );

    const beyondLast = await search({ page: 4, pageSize: 3 });
    assert.equal(beyondLast.status, 200);
    assert.deepEqual(await beyondLast.json(), {
      items: [],
      page: 4,
      pageSize: 3,
      total: 8,
    });

    const groupMatches = await (
      await search({ bloodGroup: "B+" })
    ).json();
    assert.deepEqual(groupMatches.items.map(({ name }) => name), ["Other blood group"]);

    const districtMatches = await (
      await search({ districtId: "2", upazilaId: "22" })
    ).json();
    assert.deepEqual(districtMatches.items.map(({ name }) => name), ["Other district"]);

    const upazilaMatches = await (
      await search({ upazilaId: "12" })
    ).json();
    assert.deepEqual(upazilaMatches.items.map(({ name }) => name), ["Other upazila"]);

    const emptyResults = await (
      await search({ bloodGroup: "B+", upazilaId: "12" })
    ).json();
    assert.deepEqual(emptyResults, {
      items: [],
      page: 1,
      pageSize: 10,
      total: 0,
    });

    for (const params of [{ page: 0 }, { pageSize: 51 }, { page: 10_001 }]) {
      const invalid = await search(params);
      assert.equal(invalid.status, 400);
    }

    for (const item of [...firstBody.items, ...secondBody.items, ...thirdBody.items]) {
      assert.deepEqual(Object.keys(item).sort(), [
        "bloodGroup",
        "districtId",
        "image",
        "name",
        "upazilaId",
      ]);
      const serialized = JSON.stringify(item);
      for (const privateValue of [
        "email",
        "phoneNumber",
        "password",
        "privateNotes",
        "providerId",
        "_id",
        "role",
        "status",
      ])
        assert(!serialized.includes(privateValue));
    }
  } finally {
    try {
      await closeServer(server);
    } finally {
      try {
        await client?.close();
      } finally {
        await mongod.stop();
      }
    }
  }
});
