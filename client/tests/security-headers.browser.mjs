/* global URL, process, fetch */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { chromium } from "playwright";

const origin = "http://127.0.0.1:33988";
const apiOrigin = "http://127.0.0.1:43988";

function createApiFixture() {
  const server = createServer((request, response) => {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, If-Match");
    response.setHeader("Vary", "Origin");
    response.setHeader("Cache-Control", "no-store");
    if (request.method === "OPTIONS") {
      response.writeHead(204).end();
      return;
    }

    const path = new URL(request.url ?? "/", apiOrigin).pathname;
    response.setHeader("Content-Type", "application/json");
    if (path === "/api/auth/get-session") {
      response.writeHead(200).end(JSON.stringify({ session: null, user: null }));
      return;
    }
    if (path === "/api/auth/token" || path === "/api/auth/me") {
      response.writeHead(401).end(JSON.stringify({ error: "Fixture is anonymous." }));
      return;
    }
    if (path === "/api/master-data") {
      response.writeHead(200).end(JSON.stringify({
        bloodGroups: [],
        districts: [],
        upazilas: [],
        cityCorporations: [],
      }));
      return;
    }
    if (path === "/api/donation-requests/featured") {
      response.writeHead(200).end(JSON.stringify({ items: [] }));
      return;
    }
    response.writeHead(404).end(JSON.stringify({ error: "Synthetic fixture route not found." }));
  });
  return server;
}

test("production Next pages apply nonce CSP and hydrate without policy violations", {
  timeout: 90000,
}, async (t) => {
  const api = createApiFixture();
  api.listen(43988, "127.0.0.1");
  await once(api, "listening");
  t.after(() => new Promise((resolve, reject) =>
    api.close((error) => error ? reject(error) : resolve()),
  ));

  const nextBin = new URL("node_modules/next/dist/bin/next", `file://${process.cwd()}/`).pathname;
  const child = spawn(process.execPath, [
    nextBin, "start", "client", "-p", "33988", "-H", "127.0.0.1",
  ], {
    cwd: process.cwd(),
    env: { ...process.env, NEXT_PUBLIC_API_URL: `${apiOrigin}/api` },
    stdio: "inherit",
  });
  t.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill("SIGTERM");
    await Promise.race([once(child, "exit"), delay(5000)]);
  });

  let ready = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    if (child.exitCode !== null) assert.fail("The isolated Next production server exited.");
    try {
      if ((await fetch(origin)).ok) {
        ready = true;
        break;
      }
    } catch { /* Wait for the isolated production listener. */ }
    await delay(250);
  }
  assert(ready, "The isolated Next production server did not become ready.");

  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  const browserErrors = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });
  page.setDefaultTimeout(7000);
  await context.route("**/*", (route) => {
    const requestOrigin = new URL(route.request().url()).origin;
    return requestOrigin === origin || requestOrigin === apiOrigin
      ? route.continue()
      : route.abort();
  });

  const response = await page.goto(origin);
  assert.equal(response.status(), 200);
  const policy = response.headers()["content-security-policy"];
  assert.ok(policy);
  assert.match(policy, /connect-src 'self' http:\/\/127\.0\.0\.1:43988/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.match(policy, /object-src 'none'/);
  assert.doesNotMatch(policy, /unsafe-eval/);
  const nonce = policy.match(/'nonce-([^']+)'/)?.[1];
  assert.ok(nonce, "the response CSP has a fresh nonce");

  const launcher = page.getByRole("button", { name: "Open donation education chat" });
  await launcher.waitFor({ state: "visible" });
  const scriptNonces = await page.locator("script[nonce]").evaluateAll((scripts) =>
    scripts.map((script) => script.nonce),
  );
  assert.ok(scriptNonces.length > 0, "Next.js emitted nonce-bearing scripts");
  assert.ok(scriptNonces.every((value) => value === nonce));

  await launcher.click();
  await page.getByRole("log", { name: "Donation education conversation" }).waitFor();
  const secondResponse = await page.request.get(`${origin}/search`);
  assert.notEqual(
    secondResponse.headers()["content-security-policy"],
    policy,
    "each document request receives a different nonce",
  );
  assert.equal(secondResponse.headers()["x-content-type-options"], "nosniff");
  assert.equal(secondResponse.headers()["x-frame-options"], "DENY");
  assert.equal(secondResponse.headers()["referrer-policy"], "strict-origin-when-cross-origin");
  assert.equal(secondResponse.headers()["strict-transport-security"], undefined,
    "HSTS remains an ingress decision until deployed HTTPS topology is confirmed");
  const routeNonces = new Set([nonce]);
  for (const path of [
    "/search",
    "/donation-requests",
    "/login",
    "/register",
    "/dashboard",
    "/dashboard/profile",
    "/dashboard/all-blood-donation-request",
    "/dashboard/all-users",
  ]) {
    const routeResponse = await page.request.get(origin + path, { maxRedirects: 0 });
    assert.ok([200, 307].includes(routeResponse.status()), `${path} returns or redirects safely`);
    const routePolicy = routeResponse.headers()["content-security-policy"];
    assert.ok(routePolicy, `${path} has a CSP`);
    const routeNonce = routePolicy.match(/'nonce-([^']+)'/)?.[1];
    assert.ok(routeNonce, `${path} has a per-response nonce`);
    assert.equal(routeNonces.has(routeNonce), false, `${path} gets a unique nonce`);
    routeNonces.add(routeNonce);
    assert.equal(routeResponse.headers()["x-content-type-options"], "nosniff");
    assert.equal(routeResponse.headers()["x-frame-options"], "DENY");
  }
  const missing = await page.request.get(origin + "/not-a-real-route", {
    maxRedirects: 0,
  });
  assert.equal(missing.status(), 404);
  assert.match(await missing.text(), /This page does not exist/);
  assert.deepEqual(browserErrors, [], "hydration and CSP produce no browser errors");
});
