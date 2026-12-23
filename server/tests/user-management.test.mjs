/* global fetch, URL */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import test from "node:test";
import express from "express";
import { ObjectId } from "mongodb";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { algorithm } from "../src/auth/auth.ts";
import { readAuthEnv } from "../src/config/env.ts";
import { authenticate } from "../src/middleware/auth.ts";
import {
  bootstrapFirstAdmin,
  ensureAdminControl,
  userManagementRouter,
} from "../src/modules/uploads/users/management.ts";

const settings = readAuthEnv({
  BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
  BETTER_AUTH_URL: "http://localhost:4000",
});
const pair = await generateKeyPair(algorithm);
const keys = createLocalJWKSet({
  keys: [{ ...(await exportJWK(pair.publicKey)), kid: "management-test" }],
});

function clone(value) {
  if (value instanceof ObjectId) return new ObjectId(value);
  if (value instanceof Date) return new Date(value);
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
  }
  return value;
}

function matches(document, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = document?.[key];
    if (expected instanceof ObjectId) return actual instanceof ObjectId && actual.equals(expected);
    if (expected && typeof expected === "object" && "$exists" in expected)
      return (actual !== undefined) === expected.$exists;
    if (expected && typeof expected === "object" && "$gt" in expected)
      return actual > expected.$gt;
    return actual === expected;
  });
}

function project(document, projection) {
  if (!document || !projection) return clone(document);
  const keys = Object.keys(projection).filter((key) => projection[key] === 1);
  return clone(Object.fromEntries(keys.filter((key) => key in document).map((key) => [key, document[key]])));
}

function fakeDb(inputUsers = [], inputSessions = []) {
  const state = {
    users: new Map(inputUsers.map((user) => [user._id.toHexString(), clone(user)])),
    sessions: new Map(inputSessions.map((session) => [session._id.toHexString(), clone(session)])),
    control: null,
    queue: Promise.resolve(),
  };
  const client = {
    startSession() {
      return {
        async withTransaction(callback) {
          let release;
          const previous = state.queue;
          state.queue = new Promise((resolve) => { release = resolve; });
          await previous;
          const snapshot = {
            users: new Map([...state.users].map(([key, value]) => [key, clone(value)])),
            sessions: new Map([...state.sessions].map(([key, value]) => [key, clone(value)])),
            control: clone(state.control),
          };
          try {
            return await callback();
          } catch (error) {
            state.users = snapshot.users;
            state.sessions = snapshot.sessions;
            state.control = snapshot.control;
            throw error;
          } finally {
            release();
          }
        },
        async endSession() {},
      };
    },
  };
  const db = {
    client,
    collection(name) {
      if (name === "user") {
        return {
          async findOne(filter, options = {}) {
            const user = [...state.users.values()].find((item) => matches(item, filter));
            return project(user, options.projection);
          },
          find(filter = {}, options = {}) {
            let rows = [...state.users.values()]
              .filter((user) => matches(user, filter))
              .map((user) => project(user, options.projection));
            const cursor = {
              sort(specification) {
                rows.sort((a, b) => {
                  for (const [field, direction] of Object.entries(specification)) {
                    const difference =
                      a[field] instanceof ObjectId && b[field] instanceof ObjectId
                        ? a[field].toHexString().localeCompare(b[field].toHexString())
                        : a[field] instanceof Date && b[field] instanceof Date
                          ? a[field].getTime() - b[field].getTime()
                          : String(a[field] ?? "").localeCompare(String(b[field] ?? ""));
                    if (difference) return difference * direction;
                  }
                  return 0;
                });
                return cursor;
              },
              skip(count) {
                rows = rows.slice(count);
                return cursor;
              },
              limit(count) {
                rows = rows.slice(0, count);
                return cursor;
              },
              async toArray() {
                return rows;
              },
            };
            return cursor;
          },
          async countDocuments(filter = {}) {
            return [...state.users.values()].filter((user) => matches(user, filter)).length;
          },
          async updateOne(filter, update) {
            const user = [...state.users.values()].find((item) => matches(item, filter));
            if (!user) return { matchedCount: 0, modifiedCount: 0 };
            Object.assign(user, clone(update.$set ?? {}));
            return { matchedCount: 1, modifiedCount: 1 };
          },
        };
      }
      if (name === "session") {
        return {
          async findOne(filter) {
            return [...state.sessions.values()].find((session) => matches(session, filter)) ?? null;
          },
          async deleteMany(filter) {
            const sessions = [...state.sessions.entries()].filter(([, value]) => matches(value, filter));
            for (const [key] of sessions) state.sessions.delete(key);
            return { deletedCount: sessions.length };
          },
        };
      }
      assert.equal(name, "adminControl");
      return {
        async updateOne(filter, update, options = {}) {
          if (!state.control && options.upsert) {
            state.control = { _id: filter._id, ...clone(update.$setOnInsert ?? {}) };
            return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
          }
          if (!matches(state.control, filter)) return { matchedCount: 0, modifiedCount: 0 };
          Object.assign(state.control, clone(update.$set ?? {}));
          if (update.$inc)
            for (const [key, amount] of Object.entries(update.$inc))
              state.control[key] = (state.control[key] ?? 0) + amount;
          return { matchedCount: 1, modifiedCount: 1 };
        },
        async findOne(filter, options = {}) {
          return matches(state.control, filter) ? project(state.control, options.projection) : null;
        },
        async findOneAndUpdate(filter, update, options = {}) {
          if (!matches(state.control, filter)) return null;
          for (const [key, amount] of Object.entries(update.$inc ?? {}))
            state.control[key] = (state.control[key] ?? 0) + amount;
          return project(state.control, options.projection);
        },
      };
    },
  };
  return { db, state };
}

function makeUser(role, status = "active", extra = {}) {
  const id = new ObjectId();
  return {
    _id: id,
    name: `${role} ${id.toHexString().slice(-4)}`,
    email: `${id.toHexString()}@example.invalid`,
    role,
    status,
    image: null,
    phoneNumber: "01812345678",
    password: "never return",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...extra,
  };
}

async function signToken(user, sessionId) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    sub: user._id.toHexString(),
    sid: sessionId.toHexString(),
    iss: settings.issuer,
    aud: settings.audience,
    iat: now,
    exp: now + 300,
  })
    .setProtectedHeader({ alg: algorithm, kid: "management-test" })
    .sign(pair.privateKey);
}

async function setup(t, users) {
  const sessions = users.map((user) => ({
    _id: new ObjectId(),
    userId: user._id,
    expiresAt: new Date(Date.now() + 60_000),
  }));
  const { db, state } = fakeDb(users, sessions);
  await ensureAdminControl(db);
  const guard = authenticate(db, settings, keys);
  const app = express();
  app.use("/api/users", userManagementRouter(db, guard));
  app.get("/private", guard, (req, res) => res.json(req.actor));
  app.use((error, _req, res, _next) => {
    assert.ok(error instanceof Error);
    void _next;
    res.status(500).json({ error: "Internal server error" });
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  const tokens = new Map(
    await Promise.all(users.map(async (user, index) => [
      user._id.toHexString(),
      await signToken(user, sessions[index]._id),
    ])),
  );
  async function send(path, { user, method = "GET", body, query = "" } = {}) {
    return fetch(base + path + query, {
      method,
      headers: {
        ...(user ? { authorization: `Bearer ${tokens.get(user._id.toHexString())}` } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  }
  return { db, state, users, sessions, tokens, send, base };
}

test("user list is admin-only, paged, filtered and excludes authentication fields", async (t) => {
  const admin = makeUser("admin");
  const active = makeUser("donor");
  const blocked = makeUser("volunteer", "blocked");
  const { send } = await setup(t, [admin, active, blocked]);

  assert.equal((await send("/api/users")).status, 401);
  assert.equal((await send(`/api/users/${active._id}/role`, {
    method: "PATCH",
    body: { role: "admin" },
  })).status, 401);
  assert.equal((await send(`/api/users/${active._id}/status`, {
    method: "PATCH",
    body: { status: "blocked" },
  })).status, 401);
  for (const user of [active, blocked]) assert.equal((await send("/api/users", { user })).status, 403);

  const activeResponse = await send("/api/users", { user: admin, query: "?status=active&page=1&pageSize=1" });
  assert.equal(activeResponse.status, 200);
  assert.equal(activeResponse.headers.get("cache-control"), "no-store");
  const activeBody = await activeResponse.json();
  assert.equal(activeBody.total, 2);
  assert.equal(activeBody.activeAdminCount, 1);
  assert.equal(activeBody.items.length, 1);
  assert.equal(activeBody.items[0].status, "active");
  for (const key of ["password", "phoneNumber", "token", "session", "emailVerified"])
    assert.equal(key in activeBody.items[0], false);

  const blockedBody = await (await send("/api/users", { user: admin, query: "?status=blocked" })).json();
  assert.deepEqual(blockedBody.items.map((item) => item.id), [blocked._id.toHexString()]);
  assert.equal((await send("/api/users", { user: admin, query: "?status=unknown" })).status, 400);
  assert.equal((await send("/api/users", { user: admin, query: "?status=active&status=blocked" })).status, 400);
  assert.equal((await send("/api/users", { user: admin, query: "?password=1" })).status, 400);
});

test("role changes allow all six distinct transitions and reject invalid targets or bodies", async (t) => {
  const admin = makeUser("admin");
  const targets = [
    { user: makeUser("donor"), role: "volunteer" },
    { user: makeUser("donor"), role: "admin" },
    { user: makeUser("volunteer"), role: "donor" },
    { user: makeUser("volunteer"), role: "admin" },
    { user: makeUser("admin"), role: "donor" },
    { user: makeUser("admin"), role: "volunteer" },
  ];
  const blockedDonor = makeUser("donor", "blocked");
  const { send, state } = await setup(t, [admin, ...targets.map(({ user }) => user), blockedDonor]);

  assert.equal((await send(`/api/users/${admin._id}/role`, { user: admin, method: "PATCH", body: { role: "volunteer" } })).status, 403);
  assert.equal((await send(`/api/users/${targets[1].user._id}/role`, {
    user: targets[0].user,
    method: "PATCH",
    body: { role: "admin" },
  })).status, 403);
  assert.equal((await send(`/api/users/${targets[0].user._id}/role`, {
    user: targets[2].user,
    method: "PATCH",
    body: { role: "admin" },
  })).status, 403);
  assert.equal((await send(`/api/users/${targets[0].user._id}/role`, {
    user: blockedDonor,
    method: "PATCH",
    body: { role: "admin" },
  })).status, 403);
  assert.equal((await send(`/api/users/${targets[0].user._id}/role`, {
    user: admin,
    method: "PATCH",
    body: { role: "volunteer", userId: targets[0].user._id.toHexString() },
  })).status, 400);
  assert.equal((await send(`/api/users/${targets[0].user._id}/role`, {
    user: admin,
    method: "PATCH",
    body: { role: "unknown" },
  })).status, 400);
  assert.equal((await send(`/api/users/${blockedDonor._id}/role`, {
    user: admin,
    method: "PATCH",
    body: { role: "volunteer" },
  })).status, 409);

  for (const { user, role } of targets) {
    const changed = await send(`/api/users/${user._id}/role`, {
      user: admin,
      method: "PATCH",
      body: { role },
    });
    assert.equal(changed.status, 200, `${user.role} to ${role}`);
    const changedBody = await changed.json();
    assert.equal(changedBody.role, role);
    assert.equal(state.users.get(user._id.toHexString()).role, role);
    assert.equal(
      changedBody.activeAdminCount,
      [...state.users.values()].filter((item) => item.role === "admin" && item.status === "active").length,
    );
  }

  for (const { user } of targets) {
    assert.equal((await send(`/api/users/${user._id}/role`, {
      user: admin,
      method: "PATCH",
      body: { role: state.users.get(user._id.toHexString()).role },
    })).status, 409);
  }
  const list = await (await send("/api/users", { user: admin })).json();
  assert.equal(list.activeAdminCount, 3);
});

test("blocking revokes the existing session immediately and unblocking does not restore it", async (t) => {
  const admin = makeUser("admin");
  const donor = makeUser("donor");
  const volunteer = makeUser("volunteer");
  const { send, state, base } = await setup(t, [admin, donor, volunteer]);

  assert.equal((await send("/private", { user: donor })).status, 200);
  assert.equal((await send(`/api/users/${admin._id}/status`, { user: admin, method: "PATCH", body: { status: "blocked" } })).status, 403);
  assert.equal((await send(`/api/users/${donor._id}/status`, { user: donor, method: "PATCH", body: { status: "blocked" } })).status, 403);
  assert.equal((await send(`/api/users/${donor._id}/status`, { user: volunteer, method: "PATCH", body: { status: "blocked" } })).status, 403);
  assert.equal((await send(`/api/users/${donor._id}/status`, { user: admin, method: "PATCH", body: { status: "suspended" } })).status, 400);
  assert.equal((await send(`/api/users/${donor._id}/status`, { user: admin, method: "PATCH", body: { status: "blocked", id: admin._id.toHexString() } })).status, 400);

  const blocked = await send(`/api/users/${donor._id}/status`, { user: admin, method: "PATCH", body: { status: "blocked" } });
  assert.equal(blocked.status, 200);
  assert.equal((await blocked.json()).activeAdminCount, 1);
  assert.equal((await send(`/api/users/${donor._id}/status`, {
    user: admin,
    method: "PATCH",
    body: { status: "blocked" },
  })).status, 409);
  assert.equal((await send("/private", { user: donor })).status, 401);
  assert.equal([...state.sessions.values()].some((session) => session.userId.equals(donor._id)), false);

  const unblocked = await send(`/api/users/${donor._id}/status`, { user: admin, method: "PATCH", body: { status: "active" } });
  assert.equal(unblocked.status, 200);
  assert.equal((await unblocked.json()).activeAdminCount, 1);
  assert.equal((await send(`/api/users/${donor._id}/status`, {
    user: admin,
    method: "PATCH",
    body: { status: "active" },
  })).status, 409);
  assert.equal((await send("/private", { user: donor })).status, 401);

  const refreshedSession = { _id: new ObjectId(), userId: donor._id, expiresAt: new Date(Date.now() + 60_000) };
  state.sessions.set(refreshedSession._id.toHexString(), refreshedSession);
  const refreshedToken = await signToken(donor, refreshedSession._id);
  const response = await fetch(base + "/private", {
    headers: { authorization: `Bearer ${refreshedToken}` },
  });
  assert.equal(response.status, 200);
});

test("role and status mutations reject malformed target IDs", async (t) => {
  const admin = makeUser("admin");
  const donor = makeUser("donor");
  const { send, state } = await setup(t, [admin, donor]);

  assert.equal((await send("/api/users/not-an-object-id/role", {
    user: admin,
    method: "PATCH",
    body: { role: "admin" },
  })).status, 400);
  assert.equal((await send("/api/users/not-an-object-id/status", {
    user: admin,
    method: "PATCH",
    body: { status: "blocked" },
  })).status, 400);
  assert.equal(state.users.get(donor._id.toHexString()).role, "donor");
  assert.equal(state.users.get(donor._id.toHexString()).status, "active");
});

test("concurrent cross-blocks cannot remove both active administrators", async (t) => {
  const first = makeUser("admin");
  const second = makeUser("admin");
  const { send, state } = await setup(t, [first, second]);
  const [firstBlocksSecond, secondBlocksFirst] = await Promise.all([
    send(`/api/users/${second._id}/status`, { user: first, method: "PATCH", body: { status: "blocked" } }),
    send(`/api/users/${first._id}/status`, { user: second, method: "PATCH", body: { status: "blocked" } }),
  ]);
  const statuses = [firstBlocksSecond.status, secondBlocksFirst.status].sort();
  assert.equal(statuses[0], 200);
  assert.ok(statuses[1] === 401 || statuses[1] === 403);
  assert.equal([...state.users.values()].filter((user) => user.role === "admin" && user.status === "active").length, 1);
  assert.equal([...state.users.values()].filter((user) => user.role === "admin" && user.status === "blocked").length, 1);
});

test("concurrent role demotions cannot remove the last active administrator", async (t) => {
  const first = makeUser("admin");
  const second = makeUser("admin");
  const { send, state } = await setup(t, [first, second]);
  const [firstDemotesSecond, secondDemotesFirst] = await Promise.all([
    send(`/api/users/${second._id}/role`, { user: first, method: "PATCH", body: { role: "donor" } }),
    send(`/api/users/${first._id}/role`, { user: second, method: "PATCH", body: { role: "volunteer" } }),
  ]);
  const statuses = [firstDemotesSecond.status, secondDemotesFirst.status].sort();
  assert.equal(statuses[0], 200);
  assert.ok(statuses[1] === 403 || statuses[1] === 409);
  assert.equal([...state.users.values()].filter((user) => user.role === "admin" && user.status === "active").length, 1);
});

test("first-admin bootstrap is one-time, exact-target, and serialized", async () => {
  const first = makeUser("donor");
  const second = makeUser("donor");
  const { db, state } = fakeDb([first, second], [
    { _id: new ObjectId(), userId: first._id },
    { _id: new ObjectId(), userId: second._id },
  ]);
  await ensureAdminControl(db);
  const outcomes = await Promise.allSettled([
    bootstrapFirstAdmin(db, first._id.toHexString(), first.email),
    bootstrapFirstAdmin(db, second._id.toHexString(), second.email),
  ]);
  assert.equal(outcomes.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal([...state.users.values()].filter((user) => user.role === "admin").length, 1);
  assert.equal([...state.sessions.values()].length, 1);
  await assert.rejects(
    bootstrapFirstAdmin(db, first._id.toHexString(), first.email),
    { status: 409 },
  );
  assert.equal(state.control.firstAdminUserId instanceof ObjectId, true);
  assert.ok(state.control.firstAdminCompletedAt instanceof Date);
});

test("first-admin runbook documents the guarded operator workflow", async () => {
  const runbook = await readFile(new URL("../../docs/runbooks/first-admin.md", import.meta.url), "utf8");
  for (const phrase of [
    "bootstrap-first-admin.mjs",
    "PROMOTE",
    "normalized email",
    "firstAdminCompletedAt",
    "public admin-registration",
    "rollback",
    "verify",
  ])
    assert.ok(runbook.toLowerCase().includes(phrase.toLowerCase()), phrase);
});
