/* global fetch */
import process from "node:process";
import { join } from "node:path";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { createApp } from "../src/application.ts";
import { ConfigurationError, readEnv } from "../src/config/env.ts";
import { createDatabase, Database } from "../src/db/database.ts";

const local = { MONGODB_URI: "mongodb://127.0.0.1:27017/risklife_test" };

test("configuration defaults and explicit database selection", async () => {
  const env = readEnv(local);
  assert.equal(env.port, 4000);
  assert.equal(env.clientOrigin, "http://localhost:3000");
  assert.equal(env.databaseName, "risklife_test");
  assert.equal(env.geminiApiKey, undefined);
  assert.equal(env.geminiModel, "gemini-3.5-flash-lite");
  assert.equal(readEnv({ ...local, GEMINI_API_KEY: "  project-test-key  " }).geminiApiKey, "project-test-key");
  assert.equal(readEnv({ ...local, GEMINI_MODEL: "  gemini-test-flash  " }).geminiModel, "gemini-test-flash");
  assert.equal(readEnv({ ...local, PORT: "4100" }).port, 4100);
  await createDatabase(env).close();
});

test("invalid settings fail without echoing their values", () => {
  for (const [name, value] of [
    ["PORT", "0"], ["PORT", "65536"], ["PORT", "4e3"],
    ["CLIENT_ORIGIN", "https://invalid.example/private"],
    ["CLIENT_ORIGIN", "https://sentinel@invalid.example"],
    ["MONGODB_URI", " "], ["MONGODB_URI", "https://invalid.example/db"],
    ["MONGODB_URI", "mongodb://localhost/?retryWrites=true"],
    ["MONGODB_URI", "mongodb://localhost/admin"],
    ["MONGODB_URI", "mongodb://localhost/sentinel/path"],
    ["MONGODB_URI", "mongodb://localhost:bad/sentinel"],
  ]) {
    assert.throws(() => createDatabase(readEnv({ ...local, [name]: value })),
      (error) => error instanceof ConfigurationError &&
        error.message.includes(name) && !error.message.includes("sentinel"));
  }
});

test("production frontend origin requires HTTPS", () => {
  assert.equal(
    readEnv({
      ...local,
      NODE_ENV: "production",
      CLIENT_ORIGIN: "https://risklife.example",
    }).clientOrigin,
    "https://risklife.example",
  );
  assert.throws(
    () => readEnv({
      ...local,
      NODE_ENV: "production",
      CLIENT_ORIGIN: "http://risklife.example",
    }),
    (error) => error instanceof ConfigurationError && /HTTPS/.test(error.message),
  );
});

test("Vercel preview derives only its system deployment origin", () => {
  const preview = {
    ...local,
    NODE_ENV: "production",
    VERCEL_ENV: "preview",
    VERCEL_URL: "risklife-preview.vercel.app",
  };
  assert.equal(readEnv(preview).clientOrigin, "https://risklife-preview.vercel.app");
  assert.throws(
    () => readEnv({
      ...preview,
      CLIENT_ORIGIN: "https://another-preview.example",
    }),
    /current Vercel preview origin/,
  );
});

test("missing URI stops the process before listening", () => {
  const result = spawnSync(process.execPath, [join(import.meta.dirname, "../src/server.ts")],
    { env: {}, encoding: "utf8", timeout: 5000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /^MONGODB_URI is required/);
  assert.equal(result.stdout, "");
});

function fixture() {
  const calls = [];
  const db = {
    async command(command) {
      assert.deepEqual(command, { ping: 1 });
      calls.push("ping");
    },
  };
  const client = {
    async connect() { calls.push("connect"); },
    db: () => db,
    async close() { calls.push("close"); },
  };
  return { calls, client, db, database: new Database(client) };
}

test("concurrent initialization shares a single pool, ping and Db", async () => {
  const { database, db, calls } = fixture();
  assert.throws(() => database.getDb());
  const first = database.connect();
  assert.equal(first, database.connect());
  assert.equal(await first, db);
  assert.equal(database.getDb(), db);
  assert.equal(await database.connect(), db);
  await database.ping();
  await Promise.all([database.close(), database.close()]);
  assert.deepEqual(calls, ["connect", "ping", "ping", "close"]);
  assert.throws(() => database.getDb());
  assert.throws(() => database.connect());
});

test("shutdown waits for initialization and closes once", async () => {
  const { database, calls } = fixture();
  await Promise.all([database.connect(), database.close()]);
  assert.deepEqual(calls, ["connect", "ping", "close"]);
  assert.throws(() => database.getDb());
});

test("connection or startup ping failure leaves no usable Db", async () => {
  for (const phase of ["connect", "ping"]) {
    const { database, client, db, calls } = fixture();
    const fail = async () => { throw new Error("simulated outage"); };
    if (phase === "connect") client.connect = fail;
    else db.command = fail;
    await assert.rejects(database.connect(), /simulated outage/);
    assert.throws(() => database.getDb());
    await database.close();
    assert.equal(calls.at(-1), "close");
  }
});

test("liveness stays independent during a database outage and recovery", async (t) => {
  const { database, db, calls } = fixture();
  await database.connect();
  const server = createServer(createApp("http://localhost:3000", () => database.ping()));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await database.close();
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  async function check(path, code, status) {
    const result = await fetch(base + path);
    assert.equal(result.status, code);
    assert.deepEqual(await result.json(), { status });
  }
  const command = db.command;
  await check("/ready", 200, "ready");
  db.command = async () => { throw new Error("internal sentinel"); };
  await check("/ready", 503, "unavailable");
  await check("/health", 200, "ok");
  db.command = command;
  await check("/ready", 200, "ready");
  assert.deepEqual(calls, ["connect", "ping", "ping", "ping"]);
});
