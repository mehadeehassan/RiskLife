/* global console, fetch, setTimeout, URL */
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import test from "node:test";
import express from "express";
import { ConfigurationError } from "../src/config/env.ts";
import discoveredHandler from "../src/app.ts";
import { createVercelHandler } from "../src/vercel.ts";

test("the conventional Express entrypoint imports Express and exports the Vercel handler function", async () => {
  const source = await readFile(new URL("../src/app.ts", import.meta.url), "utf8");
  assert.match(source, /import express from ["']express["']/);
  assert.equal(typeof discoveredHandler, "function");
});

test("the Vercel handler serves health and returns a normal not-found response for other API paths", async (t) => {
  const initialize = async () => {
    const app = express();
    app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
    app.use((_req, res) => res.status(404).json({ error: "Route not found" }));
    return { app };
  };
  const handler = createVercelHandler(initialize);
  const { server, base } = await listen(handler);
  t.after(() => new Promise((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve()),
  ));
  const health = await fetch(base + "/api/health");
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });
  for (const path of ["/", "/favicon.ico"]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "Route not found" });
  }
});

test("standalone Server root and favicon requests do not initialize the runtime", async (t) => {
  let calls = 0;
  const handler = createVercelHandler(async () => {
    calls++;
    throw new Error("runtime should not initialize for non-API routes");
  });
  const { server, base } = await listen(handler);
  t.after(() => new Promise((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve()),
  ));

  for (const path of ["/", "/favicon.ico"]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "Route not found" });
  }
  assert.equal(calls, 0);
});

async function listen(app) {
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    server,
    base: `http://127.0.0.1:${server.address().port}`,
  };
}

test("Vercel handler shares one concurrent initialization", async (t) => {
  let calls = 0;
  const initialize = async () => {
    calls++;
    await new Promise((resolve) => setTimeout(resolve, 20));
    const app = express();
    app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
    return { app };
  };
  const handler = createVercelHandler(initialize);
  const { server, base } = await listen(handler);
  t.after(() => new Promise((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve()),
  ));

  const responses = await Promise.all([
    fetch(base + "/api/health"),
    fetch(base + "/api/health"),
    fetch(base + "/api/health"),
  ]);
  assert.deepEqual(responses.map((response) => response.status), [200, 200, 200]);
  assert.equal(calls, 1);
});

test("Vercel handler retries after a failed initialization", async (t) => {
  let calls = 0;
  const initialize = async () => {
    calls++;
    if (calls === 1) throw new Error("simulated startup failure");
    const app = express();
    app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
    return { app };
  };
  const handler = createVercelHandler(initialize);
  const { server, base } = await listen(handler);
  t.after(() => new Promise((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve()),
  ));

  const failed = await fetch(base + "/api/health");
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { error: "Internal Server Error" });
  const recovered = await fetch(base + "/api/health");
  assert.equal(recovered.status, 200);
  assert.deepEqual(await recovered.json(), { status: "ok" });
  assert.equal(calls, 2);
});

test("unhandled API failures log sanitized stack locations without the error message", async (t) => {
  const logged = [];
  const previousError = console.error;
  console.error = (...values) => logged.push(values.join(" "));
  t.after(() => { console.error = previousError; });

  const secretMarker = "mongodb://user:password@private.invalid/db?token=hidden";
  const handler = createVercelHandler(async () => {
    const error = new Error(secretMarker);
    error.name = "MongoNetworkError";
    throw error;
  });
  const { server, base } = await listen(handler);
  t.after(() => new Promise((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve()),
  ));

  const response = await fetch(base + "/api/health");
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "Internal Server Error" });
  assert.equal(logged.length, 1);
  assert.match(logged[0], /api_unhandled_error/);
  assert.match(logged[0], /MongoNetworkError/);
  assert.doesNotMatch(logged[0], /private\.invalid|password|token=hidden/);
});

test("configuration failures include only the safe actionable configuration message in logs", async (t) => {
  const logged = [];
  const previousError = console.error;
  console.error = (...values) => logged.push(values.join(" "));
  t.after(() => { console.error = previousError; });

  const handler = createVercelHandler(async () => {
    throw new ConfigurationError("MONGODB_URI is required in the server environment.");
  });
  const { server, base } = await listen(handler);
  t.after(() => new Promise((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve()),
  ));

  const response = await fetch(base + "/api/health");
  assert.equal(response.status, 500);
  assert.match(logged[0], /MONGODB_URI is required in the server environment/);
  assert.deepEqual(await response.json(), { error: "Internal Server Error" });
});
