/* global fetch */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { createApp } from "../src/application.ts";
import { readEnv } from "../src/config/env.ts";
import { chatRouter } from "../src/modules/chat/chat.ts";

const clientOrigin = "http://client.example";
const localEnv = { MONGODB_URI: "mongodb://127.0.0.1:27017/risklife_security_test" };

async function start(t, trustedProxyHops = 0) {
  const app = createApp(
    clientOrigin,
    async () => {},
    ...Array(8).fill(undefined),
    chatRouter({}),
    trustedProxyHops,
  );
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve()),
  ));
  return `http://127.0.0.1:${server.address().port}`;
}

function assertApiHeaders(response) {
  assert.equal(response.headers.get("content-security-policy"),
    "default-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  assert.equal(response.headers.get("permissions-policy"),
    "camera=(), geolocation=(), microphone=()");
  assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("x-powered-by"), null);
  assert.equal(response.headers.get("strict-transport-security"), null);
}

test("API security headers cover success, CORS preflight, and not-found responses", async (t) => {
  const base = await start(t);
  const health = await fetch(`${base}/api/health`);
  assert.equal(health.status, 200);
  assertApiHeaders(health);

  const preflight = await fetch(`${base}/api/health`, {
    method: "OPTIONS",
    headers: {
      Origin: clientOrigin,
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "authorization",
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), clientOrigin);
  assertApiHeaders(preflight);

  const denied = await fetch(`${base}/api/health`, {
    headers: { Origin: "https://untrusted.example" },
  });
  assert.equal(denied.headers.get("access-control-allow-origin"), null);
  assertApiHeaders(denied);

  const notFound = await fetch(`${base}/api/not-a-route`);
  assert.equal(notFound.status, 404);
  assertApiHeaders(notFound);
});

test("forwarded IP spoofing cannot bypass the default per-IP chat limit", async (t) => {
  const base = await start(t);
  const endpoint = `${base}/api/chat`;
  for (let index = 0; index < 5; index++) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": `198.51.100.${index + 1}`,
      },
      body: JSON.stringify({ message: "What is the capital of France?" }),
    });
    assert.equal(response.status, 200);
    assertApiHeaders(response);
  }
  const limited = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Forwarded-For": "203.0.113.25",
    },
    body: JSON.stringify({ message: "What is the capital of France?" }),
  });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "60");
  assertApiHeaders(limited);
});

test("an explicitly configured trusted hop supplies the client IP for rate limits", async (t) => {
  const base = await start(t, 1);
  const endpoint = `${base}/api/chat`;
  for (let index = 0; index < 5; index++) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": "198.51.100.5",
      },
      body: JSON.stringify({ message: "What is the capital of France?" }),
    });
    assert.equal(response.status, 200);
  }
  const limited = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Forwarded-For": "198.51.100.5",
    },
    body: JSON.stringify({ message: "What is the capital of France?" }),
  });
  assert.equal(limited.status, 429);

  const separateClient = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Forwarded-For": "198.51.100.6",
    },
    body: JSON.stringify({ message: "What is the capital of France?" }),
  });
  assert.equal(separateClient.status, 200);
});

test("proxy hop configuration defaults to no trust and rejects malformed values", () => {
  assert.equal(readEnv(localEnv).trustedProxyHops, 0);
  assert.equal(readEnv({ ...localEnv, TRUST_PROXY_HOPS: "2" }).trustedProxyHops, 2);
  for (const value of ["", "-1", "1.5", "1e2", "9007199254740992", "true"])
    assert.throws(() => readEnv({ ...localEnv, TRUST_PROXY_HOPS: value }), /TRUST_PROXY_HOPS/);
});
