import assert from "node:assert/strict";
import test from "node:test";
import { MongoClient } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";
import {
  consumeSharedDailyCounter,
  ensureSharedStateIndexes,
  MongoRateLimitStore,
} from "../src/db/shared-state.ts";

test("MongoDB shared counters enforce atomic fixed windows and daily quotas", async () => {
  const mongod = await MongoMemoryServer.create({
    instance: { ip: "127.0.0.1", dbName: "risklife_shared_state_test" },
  });
  const client = new MongoClient(mongod.getUri("risklife_shared_state_test"));
  try {
    await client.connect();
    const db = client.db("risklife_shared_state_test");
    await ensureSharedStateIndexes(db);

    const store = new MongoRateLimitStore(db, "test");
    store.init({ windowMs: 60_000 });
    const increments = await Promise.all([
      store.increment("same-client"),
      store.increment("same-client"),
      store.increment("same-client"),
    ]);
    assert.deepEqual(
      increments.map((result) => result.totalHits).sort((left, right) => left - right),
      [1, 2, 3],
    );
    assert.equal(await store.get("same-client").then((result) => result?.totalHits), 3);

    const now = new Date("2030-01-01T23:59:50.000Z");
    const quota = await Promise.all([
      consumeSharedDailyCounter(db, "chat-daily:2030-01-01", 2, now),
      consumeSharedDailyCounter(db, "chat-daily:2030-01-01", 2, now),
      consumeSharedDailyCounter(db, "chat-daily:2030-01-01", 2, now),
    ]);
    assert.deepEqual(
      quota.map((result) => result.allowed).sort(),
      [false, true, true],
    );
    assert.deepEqual(
      quota.map((result) => result.count).sort((left, right) => left - right),
      [1, 2, 2],
    );
    assert.equal(quota[0].resetAt.toISOString(), "2030-01-02T00:00:00.000Z");
  } finally {
    await client.close();
    await mongod.stop();
  }
});
