import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { MongoClient, ObjectId } from "mongodb";
import { createAuth } from "../src/auth/auth.ts";
import { readAuthEnv } from "../src/config/env.ts";
import { seedLocalData, validateLocalSeedConfig, localSeedEmails } from "../src/seed-local-development.ts";
import { seed as seedMasterData } from "../src/modules/master-data/seed.ts";

test("local seed guards target and password without exposing secrets", () => {
  const password = "offline-fresh-password-456";
  assert.equal(validateLocalSeedConfig({ SEED_INITIAL_PASSWORD: password }, "risklife"), password);
  assert.throws(() => validateLocalSeedConfig({}, "risklife"), /SEED_INITIAL_PASSWORD/);
  assert.throws(() => validateLocalSeedConfig({ SEED_INITIAL_PASSWORD: password }, "other"), /database must be risklife/);
  assert.throws(() => validateLocalSeedConfig({ NODE_ENV: "production", SEED_INITIAL_PASSWORD: password }, "risklife"), /production/);
  assert.throws(() => validateLocalSeedConfig({ VERCEL_ENV: "production", SEED_INITIAL_PASSWORD: password }, "risklife"), /production/);
});

test("seed creates normal accounts and private owned requests, then safely skips them", async (t) => {
  const repl = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  const client = new MongoClient(repl.getUri(), { serverSelectionTimeoutMS: 3000 });
  t.after(async () => {
    await client.close();
    await repl.stop();
  });
  await client.connect();
  const db = client.db("risklife");
  await seedMasterData(db);
  const settings = readAuthEnv({
    BETTER_AUTH_URL: "http://localhost:4000",
    BETTER_AUTH_SECRET: `offline-test-secret-${randomUUID()}-${randomUUID()}`,
  });
  const auth = createAuth(db, settings, "http://localhost:3000");
  const password = `synthetic-${randomUUID()}-Password`;

  const first = await seedLocalData(db, auth, password, "http://localhost:3000");
  assert.deepEqual(first, { usersCreated: 5, usersSkipped: 0, requestsCreated: 20, requestsSkipped: 0 });
  const users = await db.collection("user").find({ email: { $in: [...localSeedEmails] } }).toArray();
  assert.equal(users.length, 5);
  assert.ok(users.every((row) => row.role === "donor" && row.status === "active"));
  const storedPasswords = await db.collection("account").find({ userId: { $in: users.map((row) => row._id) } }).toArray();
  assert.equal(storedPasswords.length, 5);
  assert.ok(storedPasswords.every((row) => typeof row.password === "string" && row.password !== password));

  const requests = await db.collection("donationRequests").find({ requesterEmail: { $in: [...localSeedEmails] } }).toArray();
  assert.equal(requests.length, 20);
  for (const user of users) assert.equal(requests.filter((row) => row.requesterId.equals(user._id)).length, 4);
  assert.ok(requests.every((row) => row.visibility === "private" && row.message.includes("not a real medical emergency")));
  assert.equal(await db.collection("donationRequests").countDocuments({ visibility: "public", status: "pending", message: { $regex: /^\[LOCAL-DEV-SEED-2026-v1-/ } }), 0);

  const mainAdminId = new ObjectId();
  await db.collection("user").insertOne({
    _id: mainAdminId,
    name: "Existing Main Admin",
    email: "existing-main-admin@risklife.test",
    role: "admin",
    status: "active",
  });
  const second = await seedLocalData(db, auth, `different-unused-${randomUUID()}`, "http://localhost:3000");
  assert.deepEqual(second, { usersCreated: 0, usersSkipped: 5, requestsCreated: 0, requestsSkipped: 20 });
  const preservedAdmin = await db.collection("user").findOne({ _id: mainAdminId });
  assert.equal(preservedAdmin?.role, "admin");
  assert.equal(preservedAdmin?.status, "active");
  assert.equal(await db.collection("user").countDocuments({ email: { $in: [...localSeedEmails] } }), 5);
  assert.equal(await db.collection("donationRequests").countDocuments({ requesterEmail: { $in: [...localSeedEmails] } }), 20);
});

