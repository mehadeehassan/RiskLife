/* global Buffer, URL, process, document, window, fetch */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { chromium } from "playwright";

const origin = "http://127.0.0.1:33987";
const api = "http://127.0.0.1:43987/api";

function createFixture() {
  const requests = [];
  let mode = "hold";
  let firstStarted = Promise.withResolvers();
  let firstRelease = Promise.withResolvers();
  const server = createServer(async (req, res) => {
    const requestUrl = new URL(req.url ?? "/", "http://fixture");
    const requestOrigin = req.headers.origin;
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Vary", "Origin");
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }
    if (requestOrigin && requestOrigin !== origin) {
      res.writeHead(403).end();
      return;
    }
    if (requestUrl.pathname !== "/api/chat" || req.method !== "POST") {
      res.writeHead(404).end();
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    if (mode === "hold") {
      firstStarted.resolve();
      await firstRelease.promise;
      mode = "success";
    }
    if (mode === "failure") {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        error: "The assistant is unavailable.",
        fallback: "I couldn't provide a reliable answer right now. Please try again later.",
      }));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      answer: "A donation service can explain its local preparation guidance.",
      clinicianNotice:
        "General education only — not medical advice. Contact a qualified healthcare professional or local donation service for personal concerns.",
      personalInfoRemoved: false,
    }));
  });
  return {
    server,
    requests,
    firstStarted: firstStarted.promise,
    releaseFirst() { firstRelease.resolve(); },
    setMode(value) { mode = value; },
  };
}

test("isolated donation education chat handles send, loading, retry and responsive layouts", {
  timeout: 90000,
}, async (t) => {
  const fixture = createFixture();
  fixture.server.listen(43987, "127.0.0.1");
  await once(fixture.server, "listening");
  t.after(async () => {
    fixture.releaseFirst();
    await new Promise((resolve, reject) =>
      fixture.server.close((error) => error ? reject(error) : resolve()),
    );
  });

  const nextBin = new URL("node_modules/next/dist/bin/next", `file://${process.cwd()}/`).pathname;
  const child = spawn(process.execPath, [
    nextBin, "start", "client", "-p", "33987", "-H", "127.0.0.1",
  ], {
    cwd: process.cwd(),
    env: { ...process.env, NEXT_PUBLIC_API_URL: api },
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
  page.setDefaultTimeout(7000);
  await context.route("**/*", (route) => {
    const requestOrigin = new URL(route.request().url()).origin;
    return requestOrigin === origin || requestOrigin === new URL(api).origin
      ? route.continue()
      : route.abort();
  });

  await page.goto(origin + "/#donation-education");
  const chat = page.getByRole("log", { name: "Donation education conversation" });
  await page.getByRole("heading", { name: /Ask about donating blood/ }).waitFor();
  assert.match(await chat.innerText(), /general information about blood donation/);
  assert.match(await page.getByText(/General education only — not medical advice/).innerText(), /qualified healthcare professional/);
  const input = page.getByRole("textbox", { name: "Your question" });
  const send = page.getByRole("button", { name: "Send question" });
  await send.click();
  await page.getByRole("status").getByText("Enter a question before sending.").waitFor();
  assert.equal(fixture.requests.length, 0, "empty input makes no request");

  await input.fill("How should I prepare before donating blood?");
  await send.click();
  await fixture.firstStarted;
  await page.getByRole("status").getByText("Preparing a response…").waitFor();
  assert.equal(await page.getByRole("button", { name: "Sending…" }).isDisabled(), true);
  assert.equal(await input.isDisabled(), true);
  await page.locator("form").evaluate((form) => form.requestSubmit());
  await delay(100);
  assert.equal(fixture.requests.length, 1, "overlapping submission is ignored");
  fixture.releaseFirst();
  await chat.getByText("A donation service can explain its local preparation guidance.").waitFor();
  assert.deepEqual(fixture.requests[0], { message: "How should I prepare before donating blood?" });

  fixture.setMode("failure");
  await input.fill("What should I know about aftercare?");
  await page.getByRole("button", { name: "Send question" }).click();
  await page.getByRole("alert").getByText(/couldn't provide a reliable answer/).waitFor();
  assert.equal(await page.locator('[data-message-role="user"]').count(), 2);
  fixture.setMode("success");
  await page.locator("#donation-education").getByRole("button", { name: "Retry" }).click();
  await chat.getByText("A donation service can explain its local preparation guidance.").last().waitFor();
  assert.equal(fixture.requests.length, 3);
  assert.equal(await page.locator('[data-message-role="user"]').count(), 2, "retry does not duplicate the user message");
  await input.fill("What should donors expect during a blood donation?");
  await input.press("Enter");
  await chat.getByText("A donation service can explain its local preparation guidance.").last().waitFor();
  assert.equal(fixture.requests.length, 4, "Enter submits a question from the keyboard");

  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      `page overflows at ${width}px`,
    );
    const bounds = await page.getByRole("button", { name: "Send question" }).boundingBox();
    assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1,
      `send button exceeds ${width}px viewport`);
  }
  await context.close();
});
