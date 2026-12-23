/* global fetch, process, console */
import express from "express";
import { createServer } from "node:http";
import { performance } from "node:perf_hooks";
import { createApp } from "../src/app.ts";

const clientOrigin = "http://risklife-profile.invalid";
const requestCount = 50;
const concurrencyLevels = [1, 5, 10];
const syntheticItems = Array.from({ length: 64 }, (_, index) => ({
  code: `district-${index + 1}`,
  label: `Synthetic district ${index + 1}`,
}));

function createSyntheticRouters() {
  const users = express.Router();
  users.get("/", (_req, res) => res.json({
    items: Array.from({ length: 10 }, (_, index) => ({
      id: `synthetic-user-${index + 1}`,
      name: `Synthetic User ${index + 1}`,
      role: "donor",
    })),
    total: 10,
  }));

  const masterData = express.Router();
  masterData.get("/", (_req, res) => res.json({ districts: syntheticItems }));

  const chat = express.Router();
  chat.post("/", express.json({ limit: "8kb" }), (req, res) => {
    if (typeof req.body?.message !== "string")
      return res.status(400).json({ error: "Synthetic fixture expects a message." });
    return res.json({
      answer: "Synthetic education response.",
      clinicianNotice: "Synthetic fixture only.",
      personalInfoRemoved: false,
    });
  });
  return { users, masterData, chat };
}

function percentile(samples, ratio) {
  const index = Math.max(0, Math.ceil(samples.length * ratio) - 1);
  return Number(samples[index].toFixed(2));
}

async function measure(base, scenario, concurrency) {
  const latencies = [];
  let errors = 0;
  let nextRequest = 0;
  const started = performance.now();

  async function worker() {
    while (true) {
      const requestIndex = nextRequest++;
      if (requestIndex >= requestCount) return;
      const requestStarted = performance.now();
      try {
        const response = await fetch(`${base}${scenario.path}`, {
          method: scenario.body ? "POST" : "GET",
          headers: {
            Origin: clientOrigin,
            ...(scenario.body && { "Content-Type": "application/json" }),
          },
          ...(scenario.body && { body: JSON.stringify(scenario.body) }),
        });
        await response.arrayBuffer();
        latencies.push(performance.now() - requestStarted);
        if (!response.ok) errors += 1;
      } catch {
        latencies.push(performance.now() - requestStarted);
        errors += 1;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker));
  const elapsedMs = performance.now() - started;
  latencies.sort((left, right) => left - right);
  return {
    route: scenario.name,
    requestCount,
    concurrency,
    elapsedMs: Number(elapsedMs.toFixed(2)),
    requestsPerSecond: Number((requestCount / (elapsedMs / 1000)).toFixed(2)),
    latencyMs: {
      p50: percentile(latencies, 0.5),
      p95: percentile(latencies, 0.95),
      p99: percentile(latencies, 0.99),
    },
    errors,
  };
}

const routers = createSyntheticRouters();
const app = createApp(
  clientOrigin,
  async () => {},
  undefined,
  undefined,
  routers.users,
  undefined,
  routers.masterData,
  undefined,
  undefined,
  undefined,
  routers.chat,
);
const server = createServer(app);

try {
  server.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const scenarios = [
    { name: "GET /api/health", path: "/api/health" },
    { name: "GET synthetic master data", path: "/api/master-data/" },
    { name: "GET synthetic user summaries", path: "/api/users/" },
    {
      name: "POST synthetic chat (provider mocked)",
      path: "/api/chat/",
      body: { message: "How can I prepare to donate blood?" },
    },
  ];
  for (const scenario of scenarios) {
    for (let index = 0; index < 5; index++) {
      const response = await fetch(`${base}${scenario.path}`, {
        method: scenario.body ? "POST" : "GET",
        headers: {
          Origin: clientOrigin,
          ...(scenario.body && { "Content-Type": "application/json" }),
        },
        ...(scenario.body && { body: JSON.stringify(scenario.body) }),
      });
      if (!response.ok)
        throw new Error(`Synthetic warmup failed for ${scenario.name}.`);
      await response.arrayBuffer();
    }
  }
  const results = [];
  for (const scenario of scenarios) {
    for (const concurrency of concurrencyLevels)
      results.push(await measure(base, scenario, concurrency));
  }
  console.log(JSON.stringify({
    environment: {
      node: process.version,
      platform: process.platform,
      host: "127.0.0.1",
      data: "synthetic",
      provider: "mocked",
      database: "not configured or accessed",
    },
    results,
  }, null, 2));
} finally {
  if (server.listening)
    await new Promise((resolve, reject) => server.close((error) =>
      error ? reject(error) : resolve(),
    ));
}
