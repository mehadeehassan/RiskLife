/* global Buffer, URL, process, document, window, fetch, getComputedStyle, requestAnimationFrame, Event */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { chromium } from "playwright";

const origin = "http://127.0.0.1:33987";
const api = "http://127.0.0.1:43987/api";
const identities = {
  donor: {
    id: "000000000000000000000001",
    name: "Fixture Donor",
    email: "fixture-donor@example.invalid",
    token: "fixture-chat-donor-token",
    session: "fixture-chat-donor-session",
  },
  volunteer: {
    id: "000000000000000000000002",
    name: "Fixture Volunteer",
    email: "fixture-volunteer@example.invalid",
    token: "fixture-chat-volunteer-token",
    session: "fixture-chat-volunteer-session",
  },
  admin: {
    id: "000000000000000000000003",
    name: "Fixture Admin",
    email: "fixture-admin@example.invalid",
    token: "fixture-chat-admin-token",
    session: "fixture-chat-admin-session",
  },
};
const testRequest = {
  id: "000000000000000000000010",
  recipientName: "Synthetic Staff Request",
  bloodGroup: "A+",
  districtId: "1",
  locationType: "upazila",
  upazilaId: "11",
  cityCorporationId: null,
  neededAt: "2030-01-01T06:00:00.000Z",
  hospital: "Synthetic Hospital",
  status: "inprogress",
  version: 1,
  createdAt: "2026-01-01T00:00:00.000Z",
};
const formattedAnswer = [
  "**Stay hydrated.** Bring your reusable bottle.",
  "",
  "Before donating:",
  "\\* Drink water.",
  "* Eat a balanced meal.",
  "",
  "After donating:",
  "1. Rest for a few minutes.",
  "2. Follow the staff's instructions.",
  "",
  "Follow these steps:",
  "Tell staff if you feel unwell.",
  "Wait until you feel steady.",
  "",
  "Untrusted text: <script>window.chatInjected = true</script>",
].join("\n");

function createFixture() {
  const requests = [];
  const staffRequest = { ...testRequest };
  const users = [
    {
      id: identities.donor.id,
      name: identities.donor.name,
      email: identities.donor.email,
      image: null,
      role: "donor",
      status: "active",
    },
    {
      id: identities.admin.id,
      name: identities.admin.name,
      email: identities.admin.email,
      image: null,
      role: "admin",
      status: "active",
    },
  ];
  const staffActions = [];
  let mode = "hold";
  let firstStarted = Promise.withResolvers();
  let firstRelease = Promise.withResolvers();
  const server = createServer(async (req, res) => {
    const requestUrl = new URL(req.url ?? "/", "http://fixture");
    const requestOrigin = req.headers.origin;
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, If-Match");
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
    const actor = Object.entries(identities).find(([, identity]) =>
      req.headers.authorization === `Bearer ${identity.token}`)?.[0];
    const authenticated = Boolean(actor);
    if (requestUrl.pathname === "/api/auth/token" || requestUrl.pathname === "/auth/token") {
      const session = (req.headers.cookie ?? "").split(/;\s*/).find((cookie) =>
        cookie.startsWith("better-auth.session_token="));
      const identity = Object.values(identities).find((candidate) =>
        session === `better-auth.session_token=${candidate.session}`);
      if (!identity)
        return send(401, { error: "Fixture session required." });
      return send(200, { token: identity.token });
    }
    if (requestUrl.pathname === "/api/auth/me" || requestUrl.pathname === "/auth/me") {
      if (!authenticated) return send(401, { error: "Fixture token required." });
      const identity = identities[actor];
      return send(200, {
        id: identity.id,
        name: identity.name,
        email: identity.email,
        image: null,
        role: actor,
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
      requestUrl.pathname === "/api/donation-requests/management" ||
      requestUrl.pathname === "/donation-requests/management"
    ) {
      if (!authenticated || (actor !== "admin" && actor !== "volunteer"))
        return send(authenticated ? 403 : 401, { error: "Fixture authorization required." });
      const status = requestUrl.searchParams.get("status");
      const items = !status || status === staffRequest.status ? [staffRequest] : [];
      return send(200, { items, total: items.length });
    }
    const statusMatch = requestUrl.pathname.match(
      /^\/(?:api\/)?donation-requests\/([a-f0-9]{24})\/status$/,
    );
    if (statusMatch && req.method === "PATCH") {
      if (!authenticated || (actor !== "admin" && actor !== "volunteer"))
        return send(authenticated ? 403 : 401, { error: "Fixture authorization required." });
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const { status } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (statusMatch[1] !== staffRequest.id || staffRequest.status !== "inprogress")
        return send(409, { error: "Fixture request changed." });
      staffActions.push({ actor, status, version: req.headers["if-match"] });
      staffRequest.status = status;
      staffRequest.version += 1;
      return send(200, staffRequest);
    }
    if (requestUrl.pathname === "/api/users" && req.method === "GET") {
      if (!authenticated || actor !== "admin")
        return send(authenticated ? 403 : 401, { error: "Fixture authorization required." });
      const page = Number(requestUrl.searchParams.get("page") ?? 1);
      const pageSize = Number(requestUrl.searchParams.get("pageSize") ?? 10);
      const status = requestUrl.searchParams.get("status");
      const filtered = users.filter((user) => !status || user.status === status);
      return send(200, {
        items: filtered,
        page,
        pageSize,
        total: filtered.length,
        activeAdminCount: users.filter(
          (user) => user.role === "admin" && user.status === "active",
        ).length,
      });
    }
    const userRoleMatch = requestUrl.pathname.match(/^\/(?:api\/)?users\/([a-f0-9]{24})\/role$/);
    if (userRoleMatch && req.method === "PATCH") {
      if (!authenticated || actor !== "admin")
        return send(authenticated ? 403 : 401, { error: "Fixture authorization required." });
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const { role } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const user = users.find((candidate) => candidate.id === userRoleMatch[1]);
      if (!user || user.id === identities.admin.id)
        return send(404, { error: "Fixture account not found." });
      user.role = role;
      return send(200, {
        ...user,
        activeAdminCount: users.filter(
          (candidate) => candidate.role === "admin" && candidate.status === "active",
        ).length,
      });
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
        role: actor,
        totalRequests: 0,
        ...(actor === "donor"
          ? {
              totalAssigned: 0,
              assignedDonationCounts: { pending: 0, inprogress: 0, done: 0, canceled: 0 },
              recentActivity: [],
            }
          : {
              activeDonors: 1,
              fundingAvailable: false,
              totalPaidMinor: null,
              uniqueContributors: null,
              fundingEnvironment: null,
            }),
        requestCounts: { pending: 0, inprogress: 0, done: 0, canceled: 0 },
        dailyRequests: Array.from({ length: 30 }, (_, index) => ({
          date: `2026-12-${String(index + 1).padStart(2, "0")}`,
          count: 0,
        })),
      });
    }
    if (requestUrl.pathname !== "/api/chat" || req.method !== "POST") {
      res.writeHead(404).end();
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const chatRequest = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    requests.push(chatRequest);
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
      answer: chatRequest.message === "Show formatted guidance."
        ? formattedAnswer
        : "A donation service can explain its local preparation guidance.",
      clinicianNotice:
        "General education only — not medical advice. Contact a qualified healthcare professional or local donation service for personal concerns.",
      personalInfoRemoved: false,
    });
  });
  return {
    server,
    requests,
    staffActions,
    staffRequest,
    users,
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
  const launcher = widget.locator('button[aria-label="Open donation education chat"]');
  assert.equal(await launcher.count(), 1, "there is exactly one launcher");
  await launcher.waitFor({ state: open ? "hidden" : "visible" });
  return { widget, panel };
}

async function assertMessageVisible(panel, role, text) {
  const conversation = panel.getByRole("log", { name: "Donation education conversation" });
  const message = conversation.locator(`[data-message-role="${role}"]`).filter({ hasText: text }).last();
  await message.waitFor({ state: "visible" });
  await message.evaluate(() =>
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  const visibility = await message.evaluate((element) => {
    const container = element.closest('[role="log"]');
    if (!container) return null;
    const messageBounds = element.getBoundingClientRect();
    const containerBounds = container.getBoundingClientRect();
    return {
      visible: messageBounds.top >= containerBounds.top - 2 &&
        messageBounds.bottom <= containerBounds.bottom + 2 &&
        messageBounds.width > 0 &&
        messageBounds.height > 0,
      message: {
        top: messageBounds.top,
        bottom: messageBounds.bottom,
        width: messageBounds.width,
        height: messageBounds.height,
      },
      container: {
        top: containerBounds.top,
        bottom: containerBounds.bottom,
        height: container.clientHeight,
        scrollHeight: container.scrollHeight,
        scrollTop: container.scrollTop,
      },
    };
  });
  assert(visibility?.visible, `${role} message is visible in the conversation area: ${JSON.stringify(visibility)}`);
  return message;
}

async function authenticateAs(context, role) {
  await context.clearCookies();
  await context.addCookies([{
    name: "better-auth.session_token",
    value: identities[role].session,
    url: origin,
  }]);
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
  const browserErrors = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });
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
  assert.equal(await panel.getByRole("group", { name: "Suggested questions" }).count(), 0);
  assert.equal(await panel.getByRole("textbox").count(), 1);
  assert.equal(await panel.getByLabel("Your question").count(), 1);
  assert.equal(await panel.getByText("0/1000").count(), 1);
  assert.equal(await panel.getByText("Avoid sharing personal details.").count(), 1);
  for (const suggestedQuestion of [
    "What affects donor eligibility?",
    "How can I prepare to donate?",
    "What happens during a donation?",
    "What should I know about aftercare?",
  ])
    assert.equal(await panel.getByRole("button", { name: suggestedQuestion }).count(), 0);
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
  const typing = panel.getByTestId("chat-typing-indicator");
  await typing.waitFor({ state: "visible" });
  assert.equal(await typing.getByRole("status", { name: "AI is typing" }).count(), 1);
  assert.equal(await typing.locator("[data-typing-dot]").count(), 3);
  assert.notEqual(
    await typing.locator("[data-typing-dot]").first()
      .evaluate((element) => getComputedStyle(element).animationName),
    "none",
    "typing dots animate while the response is pending",
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(
    await typing.locator("[data-typing-dot]").first()
      .evaluate((element) => getComputedStyle(element).animationName),
    "none",
    "reduced-motion preference disables the typing animation",
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  assert.equal(await panel.getByRole("button", { name: "Sending…" }).isDisabled(), true);
  assert.equal(await input.isDisabled(), true);
  await assertMessageVisible(
    panel,
    "user",
    "How should I prepare before donating blood?",
  );
  await panel.locator("form").evaluate((form) => form.requestSubmit());
  await delay(100);
  assert.equal(fixture.requests.length, 1, "overlapping submission is ignored");
  fixture.releaseFirst();
  await assertMessageVisible(
    panel,
    "assistant",
    "A donation service can explain its local preparation guidance.",
  );
  assert.equal(await panel.getByTestId("chat-typing-indicator").count(), 0);
  assert.deepEqual(fixture.requests[0], { message: "How should I prepare before donating blood?" });

  await input.fill("What should donors expect?");
  await input.press("Shift+Enter");
  await input.type("Explain the process.");
  assert.equal(await input.inputValue(), "What should donors expect?\nExplain the process.");
  await input.press("Enter");
  await assertMessageVisible(
    panel,
    "user",
    "What should donors expect?\nExplain the process.",
  );
  await assertMessageVisible(
    panel,
    "assistant",
    "A donation service can explain its local preparation guidance.",
  );
  assert.deepEqual(
    fixture.requests[1],
    { message: "What should donors expect?\nExplain the process." },
  );
  assert.deepEqual(
    await chat.locator("[data-message-role]").evaluateAll((elements) =>
      elements.map((element) => ({
        role: element.getAttribute("data-message-role"),
        text: element.textContent?.replace(/^(You: |Donation education assistant: )/, "").trim(),
      })),
    ),
    [
      {
        role: "assistant",
        text: "Hello! I can share general information about blood donation preparation, the donation process, and aftercare. What would you like to know?",
      },
      { role: "user", text: "How should I prepare before donating blood?" },
      {
        role: "assistant",
        text: "A donation service can explain its local preparation guidance.",
      },
      { role: "user", text: "What should donors expect?\nExplain the process." },
      {
        role: "assistant",
        text: "A donation service can explain its local preparation guidance.",
      },
    ],
    "conversation messages appear in question/answer order",
  );
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 640 });
    await chat.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await assertMessageVisible(
      panel,
      "user",
      "What should donors expect?\nExplain the process.",
    );
    await assertMessageVisible(
      panel,
      "assistant",
      "A donation service can explain its local preparation guidance.",
    );
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await chat.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    element.dispatchEvent(new Event("scroll"));
  });
  const assistantCountBeforeMarkdown = await chat.locator(
    '[data-message-role="assistant"]',
  ).count();
  await input.fill("Show formatted guidance.");
  await input.press("Enter");
  await chat.locator('[data-message-role="user"]')
    .filter({ hasText: "Show formatted guidance." }).waitFor({ state: "attached" });
  const formattedMessage = chat.locator('[data-message-role="assistant"]')
    .nth(assistantCountBeforeMarkdown);
  await formattedMessage.waitFor({ state: "attached" });
  assert.equal(await formattedMessage.locator("strong").innerText(), "Stay hydrated.");
  assert.deepEqual(await formattedMessage.locator("ul li").allInnerTexts(), [
    "Drink water.",
    "Eat a balanced meal.",
  ]);
  assert.deepEqual(await formattedMessage.locator("ol li").allInnerTexts(), [
    "Rest for a few minutes.",
    "Follow the staff's instructions.",
  ]);
  assert.equal(
    await formattedMessage.locator("p").nth(3).innerText(),
    "Follow these steps:\nTell staff if you feel unwell.\nWait until you feel steady.",
    "single newlines remain readable line breaks within a paragraph",
  );
  const formattedText = await formattedMessage.innerText();
  assert(!formattedText.includes("**"));
  assert(!formattedText.includes("\\*"));
  assert.match(formattedText, /Untrusted text: <script>window\.chatInjected = true<\/script>/);
  assert.equal(await formattedMessage.locator("script").count(), 0);
  assert.equal(await page.evaluate(() => Reflect.get(window, "chatInjected")), undefined);
  assert.deepEqual(fixture.requests[2], { message: "Show formatted guidance." });

  await page.getByRole("link", { name: "Search donors" }).click();
  await page.waitForURL((url) => url.pathname === "/search");
  ({ panel } = await assertWidget(page, true));
  await panel.getByText("How should I prepare before donating blood?").waitFor();
  assert.equal(fixture.requests.length, 3, "client-side navigation does not resend a question");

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

  await authenticateAs(context, "donor");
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
  assert.equal(await panel.getByTestId("chat-typing-indicator").count(), 0);
  assert.equal(await panel.locator('[data-message-role="user"]').count(), 2);
  await assertMessageVisible(panel, "user", "What should I know about aftercare?");
  await panel.getByRole("alert").getByRole("button", { name: "Retry" }).waitFor();
  fixture.setMode("success");
  await panel.getByRole("button", { name: "Retry" }).click();
  await panel.getByRole("log").getByText(
    "A donation service can explain its local preparation guidance.",
  ).last().waitFor();
  assert.equal(fixture.requests.length, 6);
  assert.equal(
    await panel.locator('[data-message-role="user"]').count(),
    2,
    "retry does not duplicate the user message",
  );
  const historyQuestions = Array.from(
    { length: 6 },
    (_, index) => `Additional donation question ${index + 1}?`,
  );
  const assistantMessages = chat.locator('[data-message-role="assistant"]');
  for (const question of historyQuestions) {
    const previousCount = await assistantMessages.count();
    await historyInput.fill(question);
    await historyInput.press("Enter");
    await assistantMessages.nth(previousCount).waitFor({ state: "attached" });
  }
  const initialScroll = await chat.evaluate((element) => ({
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
  }));
  assert(
    initialScroll.scrollHeight > initialScroll.clientHeight,
    "long conversation has a scrollable history",
  );
  await chat.evaluate((element) => {
    element.scrollTop = 0;
    element.dispatchEvent(new Event("scroll"));
  });
  const olderScrollAssistantIndex = await assistantMessages.count();
  await historyInput.fill("Question while reading older messages?");
  await historyInput.press("Enter");
  await assistantMessages.nth(olderScrollAssistantIndex).waitFor({ state: "attached" });
  assert.equal(
    await chat.evaluate((element) => element.scrollTop),
    0,
    "new messages do not move a reader away from older history",
  );
  await page.getByRole("button", { name: "Minimize donation education chat" }).click();
  await assertWidget(page, false);
  await page.getByRole("button", { name: "Open donation education chat" }).click();
  await assertWidget(page, true);
  assert.equal(
    await chat.evaluate((element) => element.scrollTop),
    0,
    "closing and reopening preserves an older-history reading position",
  );
  await chat.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    element.dispatchEvent(new Event("scroll"));
  });
  const bottomScrollAssistantIndex = await assistantMessages.count();
  await historyInput.fill("Question while following the latest messages?");
  await historyInput.press("Enter");
  await assistantMessages.nth(bottomScrollAssistantIndex).waitFor({ state: "attached" });
  assert(
    await chat.evaluate((element) =>
      element.scrollHeight - element.clientHeight - element.scrollTop <= 1),
    "new messages keep a reader at the conversation bottom",
  );

  await authenticateAs(context, "volunteer");
  await page.goto(origin + "/dashboard");
  await page.getByRole("region", { name: "Staff welcome" }).waitFor();
  await assertWidget(page, false);
  assert.equal(await page.getByRole("link", { name: "All users", exact: true }).count(), 0);
  await page.getByRole("link", { name: "Request management", exact: true }).waitFor();
  await page.getByRole("button", { name: "Open donation education chat" }).click();
  ({ panel } = await assertWidget(page, true));
  const volunteerInput = panel.getByRole("textbox", { name: "Your question" });
  await volunteerInput.fill("How can volunteers support donation education?");
  await volunteerInput.press("Enter");
  await panel.getByRole("log").getByText(
    "A donation service can explain its local preparation guidance.",
  ).waitFor();
  await page.getByRole("button", { name: "Minimize donation education chat" }).click();
  await page.getByRole("link", { name: "Request management", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/dashboard/all-blood-donation-request");
  await assertWidget(page, false);
  await page.getByRole("heading", { name: "Volunteer request queue" }).waitFor();
  await page.getByRole("heading", { name: "Synthetic Staff Request" }).waitFor();
  await page.getByRole("button", { name: "Open donation education chat" }).click();
  ({ panel } = await assertWidget(page, true));
  await panel.getByText("How can volunteers support donation education?").waitFor();
  await page.getByRole("button", { name: "Minimize donation education chat" }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Mark done" }).click();
  await page.locator('[data-toast-kind="success"]')
    .getByText("Request marked done.").waitFor();
  assert.deepEqual(fixture.staffActions.at(-1), {
    actor: "volunteer",
    status: "done",
    version: "1",
  });
  await page.getByRole("link", { name: "Profile", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/dashboard/profile");
  await assertWidget(page, false);

  await authenticateAs(context, "admin");
  await page.goto(origin + "/dashboard");
  await page.getByRole("region", { name: "Staff welcome" }).waitFor();
  await assertWidget(page, false);
  await page.getByRole("link", { name: "All users", exact: true }).waitFor();
  await page.getByRole("link", { name: "Request management", exact: true }).waitFor();
  await page.getByRole("button", { name: "Open donation education chat" }).focus();
  await page.keyboard.press("Enter");
  ({ panel } = await assertWidget(page, true));
  const adminInput = panel.getByRole("textbox", { name: "Your question" });
  await adminInput.fill("What should donors know about aftercare?");
  await adminInput.press("Enter");
  await panel.getByRole("log").getByText(
    "A donation service can explain its local preparation guidance.",
  ).waitFor();
  await page.getByRole("link", { name: "All users", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/dashboard/all-users");
  ({ panel } = await assertWidget(page, true));
  await panel.getByText("What should donors know about aftercare?").waitFor();
  await page.getByRole("main").getByRole("heading", { name: "All users", exact: true }).waitFor();
  await page.getByRole("button", { name: "Minimize donation education chat" }).click();
  await page.getByRole("button", { name: "Make Volunteer Fixture Donor" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm" }).click();
  await page.locator('[data-toast-kind="success"]')
    .getByText("Fixture Donor is now a volunteer.").waitFor();
  assert.equal(fixture.users[0].role, "volunteer");
  await page.getByRole("link", { name: "Request management", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/dashboard/all-blood-donation-request");
  await assertWidget(page, false);
  await page.getByRole("heading", { name: "All donation requests" }).waitFor();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "Done", exact: true })
    .waitFor({ state: "visible" });
  assert.equal(await page.getByRole("button", { name: "Done", exact: true })
    .getAttribute("aria-pressed"), "true");
  await page.getByRole("link", { name: "Profile", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/dashboard/profile");
  await assertWidget(page, false);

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
    const panelBounds = await panel.boundingBox();
    const educationNoticeBounds = await panel.getByRole("note").boundingBox();
    const privacyNoticeBounds = await panel.getByText(
      "Avoid sharing personal details.",
      { exact: true },
    ).boundingBox();
    const conversationBounds = await chat.boundingBox();
    assert(panelBounds && educationNoticeBounds && privacyNoticeBounds && conversationBounds);
    assert(
      educationNoticeBounds.y >= panelBounds.y &&
        educationNoticeBounds.y + educationNoticeBounds.height <= panelBounds.y + panelBounds.height,
      `education notice stays visible inside the panel at ${width}px`,
    );
    assert(
      privacyNoticeBounds.y >= panelBounds.y &&
        privacyNoticeBounds.y + privacyNoticeBounds.height <= panelBounds.y + panelBounds.height,
      `privacy notice stays visible inside the panel at ${width}px: ${JSON.stringify({
        panelBounds,
        privacyNoticeBounds,
        conversationBounds,
      })}`,
    );
    assert(
      conversationBounds.height >= 208,
      `conversation keeps at least 208px of height at ${width}px`,
    );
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
  const hydrationFailures = browserErrors.filter((message) =>
    /hydration|hydrating|didn't match|server rendered html|text content does not match/i.test(message));
  assert.deepEqual(hydrationFailures, [], "no hydration errors occur during route changes");
});
