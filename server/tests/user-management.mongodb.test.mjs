/* global fetch, process */
import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import { MongoClient, ObjectId } from "mongodb";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import {
  bootstrapFirstAdmin,
  ensureAdminControl,
  ensureUserManagementIndexes,
  userManagementRouter,
} from "../src/modules/uploads/users/management.ts";

const databaseName = "risklife_admin_management_test";

function user(role, name, status = "active") {
  const _id = new ObjectId();
  return {
    _id,
    name,
    email: `${_id.toHexString()}@example.invalid`,
    image: null,
    role,
    status,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
}

async function closeServer(server) {
  if (!server) return;
  await new Promise((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve()),
  );
}

test("admin account transactions use an isolated MongoDB replica set", {
  timeout: 120_000,
}, async () => {
  process.env.MONGOMS_RUNTIME_DOWNLOAD = "false";
  const replicaSet = await MongoMemoryReplSet.create({
    instanceOpts: [{
      ip: "127.0.0.1",
      dbName: databaseName,
      storageEngine: "wiredTiger",
    }],
    replSet: {
      count: 1,
      ip: "127.0.0.1",
      dbName: databaseName,
      storageEngine: "wiredTiger",
    },
  });
  let client;
  let server;

  try {
    const uri = replicaSet.getUri(databaseName);
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\//);
    assert.match(uri, /risklife_admin_management_test/);
    assert.match(uri, /replicaSet=/);
    client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
    await client.connect();

    const db = client.db(databaseName);
    const adminA = user("admin", "Synthetic Admin A");
    const adminB = user("admin", "Synthetic Admin B");
    const donor = user("donor", "Synthetic Donor");
    const users = db.collection("user");
    await users.insertMany([adminA, adminB, donor]);
    await db.collection("session").insertMany([
      { _id: new ObjectId(), userId: donor._id, token: "synthetic-donor-session" },
      { _id: new ObjectId(), userId: adminA._id, token: "synthetic-admin-a-session" },
      { _id: new ObjectId(), userId: adminB._id, token: "synthetic-admin-b-session" },
    ]);
    await ensureAdminControl(db);
    await ensureUserManagementIndexes(db);

    const actorTokens = new Map([
      ["synthetic-admin-a", adminA._id],
      ["synthetic-admin-b", adminB._id],
      ["synthetic-donor", donor._id],
    ]);
    const guard = async (req, res, next) => {
      const userId = actorTokens.get(req.headers.authorization?.replace(/^Bearer /, ""));
      if (!userId) return res.status(401).json({ error: "Unauthorized" });
      const account = await users.findOne(
        { _id: userId },
        { projection: { _id: 1, role: 1, status: 1, name: 1, email: 1 } },
      );
      if (!account || account.status !== "active")
        return res.status(401).json({ error: "Unauthorized" });
      req.actor = {
        id: account._id.toHexString(),
        role: account.role,
        status: account.status,
        name: account.name,
        email: account.email,
      };
      return next();
    };
    const app = express();
    app.use("/api/users", userManagementRouter(db, guard));
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}/api/users`;

    async function mutate(actorToken, path, body) {
      const response = await fetch(`${base}/${path}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${actorToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    }

    const blockDonor = await mutate(
      "synthetic-admin-a",
      `${donor._id.toHexString()}/status`,
      { status: "blocked" },
    );
    assert.equal(blockDonor.status, 200);
    assert.equal((await users.findOne({ _id: donor._id })).status, "blocked");
    assert.equal(await db.collection("session").countDocuments({ userId: donor._id }), 0);

    const unblockDonor = await mutate(
      "synthetic-admin-a",
      `${donor._id.toHexString()}/status`,
      { status: "active" },
    );
    assert.equal(unblockDonor.status, 200);
    assert.equal((await users.findOne({ _id: donor._id })).status, "active");
    assert.equal(await db.collection("session").countDocuments({ userId: donor._id }), 0);

    const promoteDonor = await mutate(
      "synthetic-admin-a",
      `${donor._id.toHexString()}/role`,
      { role: "volunteer" },
    );
    assert.equal(promoteDonor.status, 200);
    assert.equal((await users.findOne({ _id: donor._id })).role, "volunteer");

    const concurrent = await Promise.all([
      mutate("synthetic-admin-a", `${adminB._id.toHexString()}/role`, { role: "volunteer" }),
      mutate("synthetic-admin-b", `${adminA._id.toHexString()}/status`, { status: "blocked" }),
    ]);
    assert.equal(concurrent.filter(({ status }) => status === 200).length, 1);
    assert(concurrent.every(({ status }) => [200, 403, 409].includes(status)));
    assert.equal(await users.countDocuments({ role: "admin", status: "active" }), 1);

    const blockedA = await users.findOne({ _id: adminA._id });
    const blockedB = await users.findOne({ _id: adminB._id });
    if (blockedA.status === "blocked")
      assert.equal(await db.collection("session").countDocuments({ userId: adminA._id }), 0);
    if (blockedB.status === "blocked")
      assert.equal(await db.collection("session").countDocuments({ userId: adminB._id }), 0);
    assert(
      (blockedA.role === "admin" && blockedA.status === "active") ||
      (blockedB.role === "admin" && blockedB.status === "active"),
      "concurrent operations must retain one active administrator",
    );
  } finally {
    await closeServer(server);
    await client?.close();
    await replicaSet.stop();
  }

  const bootstrapSet = await MongoMemoryReplSet.create({
    instanceOpts: [{
      ip: "127.0.0.1",
      dbName: "risklife_admin_bootstrap_test",
      storageEngine: "wiredTiger",
    }],
    replSet: {
      count: 1,
      ip: "127.0.0.1",
      dbName: "risklife_admin_bootstrap_test",
      storageEngine: "wiredTiger",
    },
  });
  let bootstrapClient;
  try {
    const uri = bootstrapSet.getUri("risklife_admin_bootstrap_test");
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\//);
    assert.match(uri, /replicaSet=/);
    bootstrapClient = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
    await bootstrapClient.connect();
    const bootstrapDb = bootstrapClient.db("risklife_admin_bootstrap_test");
    const candidates = [
      user("donor", "Bootstrap Candidate A"),
      user("donor", "Bootstrap Candidate B"),
    ];
    await bootstrapDb.collection("user").insertMany(candidates);
    await bootstrapDb.collection("session").insertMany(
      candidates.map((candidate) => ({
        _id: new ObjectId(),
        userId: candidate._id,
        token: `synthetic-${candidate._id.toHexString()}`,
      })),
    );

    const results = await Promise.allSettled(
      candidates.map((candidate) =>
        bootstrapFirstAdmin(bootstrapDb, candidate._id.toHexString(), candidate.email)),
    );
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    const rejection = results.find((result) => result.status === "rejected");
    assert.equal(rejection?.status, "rejected");
    assert.equal(rejection.reason.status, 409);
    assert.equal(
      await bootstrapDb.collection("user").countDocuments({ role: "admin", status: "active" }),
      1,
    );
    const marker = await bootstrapDb.collection("adminControl").findOne({
      _id: "role-status",
      firstAdminCompletedAt: { $exists: true },
    });
    assert(marker?.firstAdminUserId instanceof ObjectId);
    assert.equal(
      await bootstrapDb.collection("session").countDocuments({ userId: marker.firstAdminUserId }),
      0,
    );
  } finally {
    await bootstrapClient?.close();
    await bootstrapSet.stop();
  }
});
