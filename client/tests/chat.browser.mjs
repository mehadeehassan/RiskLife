/* global Buffer, URL, process, document, window, fetch, getComputedStyle */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { chromium } from "playwright";

const origin = "http://127.0.0.1:33987";
const api = "http://127.0.0.1:43987/api";
const sessionCookie = "better-auth.session_token=fixture-chat-donor-session";
const fixtureToken = "fixture-chat-donor-token";

function createFixture() {
  const requests = [];
  let mode = "hold";
  let firstStarted = Promise.withResolvers();
  let firstRelease = Promise.withResolvers();
  const server = createServer(async (req, res) => {
    const requestUrl = new URL(req.url ?? "/", "http://fixture");
    const requestOrigin = req.headers.origin;
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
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
    const send = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const authenticated = req.headers.authorization === `Bearer ${fixtureToken}`;
    if (requestUrl.pathname === "/api/auth/token" || requestUrl.pathname === "/auth/token") {
      if (!(req.headers.cookie ?? "").split(/;\s*/).includes(sessionCookie))
        return send(401, { error: "Fixture session required." });
      return send(200, { token: fixtureToken });
    }
    if (requestUrl.pathname === "/api/auth/me" || requestUrl.pathname === "/auth/me") {
      if (!authenticated) return send(401, { error: "Fixture token required." });
      return send(200, {
        id: "000000000000000000000001",
        name: "Fixture Donor",
        email: "fixture-donor@example.invalid",
        image: null,
        role: "donor",
        status: "active",
        bloodGroup: "A+",
        districtId: null,
        upazilaId: null,
        phoneNumber: null,
      });
    }
    if (requestUrl.pathname === "/api/master-data" || requestUrl.pathname === "/master-data")
      return send(200, {
        bloodGroups: [{ code: "A_POSITIVE", label: "A+" }],
        districts: [],
        upazilas: [],
        cityCorporations: [],
      });
    if (
      requestUrl.pathname === "/api/donation-requests/featured" ||
      requestUrl.pathname === "/donation-requests/featured"
    )
      return send(200, { items: [] });
    if (
      requestUrl.pathname === "/api/donation-requests/my" ||
      requestUrl.pathname === "/donation-requests/my"
    ) {
      if (!authenticated) return send(401, { error: "Fixture token required." });
      return send(200, { items: [], total: 0 });
    }
    if (
      requestUrl.pathname === "/api/donation-requests" ||
      requestUrl.pathname === "/donation-requests"
    )
      return send(200, { items: [], total: 0 });
    if (
      requestUrl.pathname === "/api/dashboard/metrics" ||
      requestUrl.pathname === "/dashboard/metrics"
    ) {
      if (!authenticated) return send(401, { error: "Fixture token required." });
      return send(200, {
        role: "donor",
        totalRequests: 0,
        activeDonors: 0,
        fundingAvailable: false,
        totalPaidMinor: null,
        uniqueContributors: null,
        fundingEnvironment: null,
        requestCounts: { pending: 0, inprogress: 0, done: 0, canceled: 0 },
        dailyRequests: [],
      });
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
      send(503, {
        error: "The assistant is unavailable.",
        fallback: "I couldn't provide a reliable answer right now. Please try again later.",
      });
      return;
    }
    send(200, {
      answer: "A donation service can explain its local preparation guidance.",
      clinicianNotice:
        "General education only — not medical advice. Contact a qualified healthcare professional or local donation service for personal concerns.",
      personalInfoRemoved: false,
    });
  });
  return {
    server,
    requests,
    firstStarted: firstStarted.promise,
    releaseFirst() { firstRelease.resolve(); },
    setMode(value) { mode = value; },
  };
}

async function assertWidget(page, open) {
  const widget = page.getByTestId("global-donation-education-chat");
  await widget.waitFor({ state: "attached" });
  assert.equal(await widget.count(), 1, "there is exactly one global chat widget");
  const panel = widget.getByTestId("chat-panel");
  await panel.waitFor({ state: open ? "visible" : "hidden" });
  assert.equal(
    await page.getByRole("button", { name: "Open donation education chat" }).count(),
    open ? 0 : 1,
  );
  return { widget, panel };
}

test("global donation education chat persists across routes and fits responsive layouts", {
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

  await page.goto(origin + "/");
  await assertWidget(page, false);
  const launcher = page.getByRole("button", { name: "Open donation education chat" });
  await launcher.focus();
  await page.keyboard.press("Enter");
  let { panel } = await assertWidget(page, true);
  const chat = panel.getByRole("log", { name: "Donation education conversation" });
  assert.equal(await panel.getAttribute("aria-modal"), "false");
  assert.match(await chat.innerText(), /general information about blood donation/);
  assert.match(
    await panel.getByText(/General education only — not medical advice/).innerText(),
    /qualified healthcare professional/,
  );
  const input = panel.getByRole("textbox", { name: "Your question" });
  const send = panel.getByRole("button", { name: "Send question" });
  assert.equal(await page.evaluate(() => document.activeElement?.id), "donation-education-question");
  await page.keyboard.press("Tab");
  assert.equal(
    await send.evaluate((element) => element.matches(":focus-visible")),
    true,
    "keyboard focus remains visible",
  );
  await page.keyboard.press("Shift+Tab");
  await send.click();
  await panel.getByRole("status").getByText("Enter a question before sending.").waitFor();
  assert.equal(fixture.requests.length, 0, "empty input makes no request");

  await input.fill("How should I prepare before donating blood?");
  await send.click();
  await fixture.firstStarted;
  await chat.getByRole("status").getByText("Preparing a response…").waitFor();
  assert.equal(await panel.getByRole("button", { name: "Sending…" }).isDisabled(), true);
  assert.equal(await input.isDisabled(), true);
  await panel.locator("form").evaluate((form) => form.requestSubmit());
  await delay(100);
  assert.equal(fixture.requests.length, 1, "overlapping submission is ignored");
  fixture.releaseFirst();
  await chat.getByText("A donation service can explain its local preparation guidance.").waitFor();
  assert.deepEqual(fixture.requests[0], { message: "How should I prepare before donating blood?" });

  await input.fill("What should donors expect?");
  await input.press("Shift+Enter");
  await input.type("Explain the process.");
  assert.equal(await input.inputValue(), "What should donors expect?\nExplain the process.");
  await input.press("Enter");
  await chat.getByText("A donation service can explain its local preparation guidance.").last().waitFor();
  assert.deepEqual(
    fixture.requests[1],
    { message: "What should donors expect?\nExplain the process." },
  );

  await page.getByRole("link", { name: "Search donors" }).click();
  await page.waitForURL((url) => url.pathname === "/search");
  ({ panel } = await assertWidget(page, true));
  await panel.getByText("How should I prepare before donating blood?").waitFor();
  assert.equal(fixture.requests.length, 2, "client-side navigation does not resend a question");

  await page.getByRole("button", { name: "Minimize donation education chat" }).click();
  await assertWidget(page, false);
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
    "Open donation education chat",
    "closing returns keyboard focus to the launcher",
  );
  await page.getByRole("button", { name: "Open donation education chat" }).click();
  ({ panel } = await assertWidget(page, true));
  await panel.getByText("What should donors expect?").waitFor();

  await page.goto(origin + "/donation-requests");
  await assertWidget(page, false);
  for (const route of ["/login", "/register"]) {
    await page.goto(origin + route);
    await assertWidget(page, false);
  }

  await context.addCookies([{
    name: "better-auth.session_token",
    value: "fixture-chat-donor-session",
    url: origin,
  }]);
  await page.goto(origin + "/dashboard");
  await page.getByRole("heading", { name: "Dashboard" }).waitFor();
  await assertWidget(page, false);
  await page.getByRole("button", { name: "Open donation education chat" }).focus();
  await page.keyboard.press("Enter");
  ({ panel } = await assertWidget(page, true));
  const dashboardInput = panel.getByRole("textbox", { name: "Your question" });
  await dashboardInput.fill("How can donors prepare?");
  await dashboardInput.press("Enter");
  await panel.getByRole("log").getByText(
    "A donation service can explain its local preparation guidance.",
  ).last().waitFor();
  await page.getByRole("link", { name: "Profile", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/dashboard/profile");
  ({ panel } = await assertWidget(page, true));
  await panel.getByText("How can donors prepare?").waitFor();
  await page.getByRole("link", { name: "My requests", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/dashboard/my-donation-requests");
  ({ panel } = await assertWidget(page, true));
  await panel.getByText("How can donors prepare?").waitFor();

  fixture.setMode("failure");
  const historyInput = panel.getByRole("textbox", { name: "Your question" });
  await historyInput.fill("What should I know about aftercare?");
  await panel.getByRole("button", { name: "Send question" }).click();
  await panel.getByRole("alert").getByText(/couldn't provide a reliable answer/).waitFor();
  assert.equal(await panel.locator('[data-message-role="user"]').count(), 2);
  fixture.setMode("success");
  await panel.getByRole("button", { name: "Retry" }).click();
  await panel.getByRole("log").getByText(
    "A donation service can explain its local preparation guidance.",
  ).last().waitFor();
  assert.equal(fixture.requests.length, 5);
  assert.equal(
    await panel.locator('[data-message-role="user"]').count(),
    2,
    "retry does not duplicate the user message",
  );

  await page.goto(origin + "/");
  await assertWidget(page, false);
  await page.getByRole("button", { name: "Open donation education chat" }).focus();
  await page.keyboard.press("Enter");
  ({ panel } = await assertWidget(page, true));
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(
    await panel.evaluate((element) => getComputedStyle(element).animationName),
    "none",
    "reduced motion disables the panel animation",
  );
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 640 });
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      `page overflows at ${width}px`,
    );
    const bounds = await panel.boundingBox();
    assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1,
      `chat panel exceeds ${width}px viewport`);
    assert(bounds.y >= 0 && bounds.y + bounds.height <= 641,
      `chat panel exceeds viewport height at ${width}px`);
    const sendButton = panel.getByRole("button", { name: "Send question" });
    await sendButton.scrollIntoViewIfNeeded();
    const sendBounds = await sendButton.boundingBox();
    assert(sendBounds && sendBounds.x >= 0 && sendBounds.x + sendBounds.width <= width + 1,
      `send button exceeds ${width}px viewport`);
  }
  await page.getByRole("button", { name: "Minimize donation education chat" }).click();
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 640 });
    const launcherBounds = await page
      .getByRole("button", { name: "Open donation education chat" })
      .boundingBox();
    assert(launcherBounds && launcherBounds.x >= 0 && launcherBounds.x + launcherBounds.width <= width + 1);
    assert(launcherBounds.y >= 0 && launcherBounds.y + launcherBounds.height <= 641);
  }
  await context.close();
});
