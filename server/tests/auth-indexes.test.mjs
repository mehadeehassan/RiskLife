import assert from "node:assert/strict";
import test from "node:test";
import { MongoServerError } from "mongodb";
import { ensureAuthIndexes } from "../src/auth/auth.ts";

function fixture() {
  const indexes = {
    user: [{ key: { email: 1 }, name: "user_email_uidx", unique: true }],
    session: [
      { key: { token: 1 }, name: "session_token_uidx", unique: true },
      { key: { userId: 1 }, name: "session_userId_idx" },
    ],
    account: [{ key: { userId: 1 }, name: "account_userId_idx" }],
    rateLimit: [{ key: { key: 1 }, name: "rateLimit_key_uidx", unique: true }],
  };
  const writes = [];
  const db = {
    collection(name) {
      return {
        listIndexes: () => ({ toArray: async () => {
          if (!indexes[name]) throw new MongoServerError({ code: 26, errmsg: "NamespaceNotFound" });
          return indexes[name].slice();
        } }),
        async createIndex(key, options) {
          const current = indexes[name] ??= [];
          if (current.some(i => JSON.stringify(i.key) === JSON.stringify(key)))
            throw new MongoServerError({ code: 85, errmsg: "IndexOptionsConflict" });
          writes.push({ name, key, ...options });
          current.push({ key, ...options });
        },
      };
    },
  };
  return { db, indexes, writes };
}

test("custom Atlas auth names survive startup and a repeat run adds nothing", async () => {
  const { db, indexes, writes } = fixture();
  const original = JSON.stringify(indexes.user);
  await ensureAuthIndexes(db);
  await ensureAuthIndexes(db);
  assert.equal(JSON.stringify(indexes.user), original);
  assert.deepEqual(writes, [
    { name: "session", key: { expiresAt: 1 }, expireAfterSeconds: 0 },
    { name: "account", key: { providerId: 1, accountId: 1 }, unique: true },
  ]);
});

test("fresh namespaces get all seven indexes once", async () => {
  const { db, indexes, writes } = fixture();
  for (const name of Object.keys(indexes)) delete indexes[name];
  await ensureAuthIndexes(db);
  await ensureAuthIndexes(db);
  assert.equal(writes.length, 7);
  assert.equal(writes.filter(i => i.unique).length, 4);
});

for (const [label, change] of Object.entries({
  nonunique: { unique: false }, sparse: { sparse: true }, partial: { partialFilterExpression: { active: true } },
  collation: { collation: { locale: "en" } }, hidden: { hidden: true },
})) {
  test("rejects incompatible email index without modifying it: " + label, async () => {
    const { db, indexes, writes } = fixture();
    Object.assign(indexes.user[0], change);
    await assert.rejects(ensureAuthIndexes(db), /Incompatible auth index on user.email/);
    assert.deepEqual(writes, []);
  });
}

test("wrong session expiry cannot silently replace the zero-second TTL", async () => {
  const { db, indexes, writes } = fixture();
  indexes.session.push({ key: { expiresAt: 1 }, expireAfterSeconds: 60 });
  await assert.rejects(ensureAuthIndexes(db), /session.expiresAt/);
  assert.deepEqual(writes, []);
});

test("reversed compound keys cannot satisfy the required account index", async () => {
  const { db, indexes, writes } = fixture();
  indexes.account.push({ key: { accountId: 1, providerId: 1 }, unique: true });
  await ensureAuthIndexes(db);
  assert.deepEqual(writes.at(-1).key, { providerId: 1, accountId: 1 });
});

test("permission errors and actual creation conflicts propagate", async () => {
  for (const code of [13, 85]) {
    const error = new MongoServerError({ code, errmsg: "index error" });
    const collection = {
      listIndexes: () => ({ toArray: async () => {
        if (code === 13) throw error;
        return [];
      } }),
      async createIndex() { throw error; },
    };
    await assert.rejects(ensureAuthIndexes({ collection: () => collection }), e => e === error);
  }
});
