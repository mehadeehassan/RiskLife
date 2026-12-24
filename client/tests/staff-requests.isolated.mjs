/* global Buffer, fetch, URL, process */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { chromium } from "playwright";

const origin = "http://127.0.0.1:33986";
const api = "http://127.0.0.1:43986/api";
const sessionCookie = "better-auth.session_token=fixture-staff-session";
const fixtureToken = "fixture-staff-token";
const pageSize = 10;

function request(id, recipientName, status, version = 1) {
  return {
    id: id.toString(16).padStart(24, "0"),
    recipientName,
    bloodGroup: "A+",
    districtId: "1",
    locationType: "upazila",
    upazilaId: "11",
    cityCorporationId: null,
    neededAt: "2030-01-01T06:00:00.000Z",
    hospital: `${recipientName} Hospital`,
    address: "Synthetic address",
    message: "Synthetic fixture",
    contactNumber: "01712345678",
    requesterEmail: "private@example.invalid",
    status,
    version,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 20 - id)).toISOString(),
  };
}

function createFixture() {
  const requests = [
    request(1, "Pending recipient", "pending"),
    request(2, "In-progress recipient", "inprogress"),
    request(3, "Retry recipient", "pending"),
    ...Array.from({ length: 8 }, (_, index) =>
      request(index + 4, `Pending recipient ${index + 2}`, "pending")),
    request(12, "Last page recipient", "pending"),
  ];
  requests[1].assignedDonorId = "synthetic-assigned-donor";
  requests[1].assignedDonorName = "Synthetic assigned donor";
  requests[1].assignedDonorEmail = "assigned-donor@example.invalid";
  requests[1].assignedDonorPhoneNumber = "01712345678";
  const listRequests = [];
  const mutations = [];
  let role = "admin";
  let holdFirstList = true;
  let failNextList = false;
  let failNextMutation = false;
  const firstListStarted = Promise.withResolvers();
  const firstListRelease = Promise.withResolvers();

  const server = createServer(async (req, res) => {
    const requestUrl = new URL(req.url ?? "/", "http://fixture");
    const requestOrigin = req.headers.origin;
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "GET, PATCH, OPTIONS");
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
    const isAuthenticated = req.headers.authorization === `Bearer ${fixtureToken}`;
    const requireAuthentication = () => {
      if (isAuthenticated) return true;
      send(401, { error: "Fixture token required." });
      return false;
    };

    if (requestUrl.pathname === "/api/auth/token" || requestUrl.pathname === "/auth/token") {
      if (!(req.headers.cookie ?? "").split(/;\s*/).includes(sessionCookie))
        return send(401, { error: "Fixture session required." });
      return send(200, { token: fixtureToken });
    }
    if (requestUrl.pathname === "/api/auth/me" || requestUrl.pathname === "/auth/me") {
      if (!isAuthenticated) return send(401, { error: "Fixture token required." });
      return send(200, {
        id: role === "admin" ? "000000000000000000000001" : "000000000000000000000002",
        name: role === "admin" ? "Fixture Admin" : role === "volunteer" ? "Fixture Volunteer" : "Fixture Donor",
        email: "fixture@example.invalid",
        image: null,
        role,
        status: "active",
        bloodGroup: null,
        districtId: null,
        upazilaId: null,
      });
    }
    if (requestUrl.pathname === "/api/dashboard/metrics" ||
        requestUrl.pathname === "/dashboard/metrics") {
      if (!isAuthenticated) return send(401, { error: "Fixture token required." });
      return send(200, {
        role,
        totalRequests: requests.length,
        activeDonors: 1,
        fundingAvailable: false,
        totalPaidMinor: null,
        uniqueContributors: null,
        fundingEnvironment: null,
        requestCounts: { pending: 10, inprogress: 1, done: 0, canceled: 0 },
        dailyRequests: [],
      });
    }
    if (requestUrl.pathname === "/api/master-data" || requestUrl.pathname === "/master-data") {
      return send(200, {
        bloodGroups: [{ code: "A_POSITIVE", label: "A+" }],
        districts: [{ code: "1", name: "Test District", nameBn: "Test District" }],
        upazilas: [{ code: "11", name: "Test Area", nameBn: "Test Area", districtId: "1" }],
        cityCorporations: [{
          code: "12",
          name: "Test City",
          nameBn: "Test City",
          districtId: "1",
        }],
      });
    }
    if (requestUrl.pathname === "/api/donation-requests/management" ||
        requestUrl.pathname === "/donation-requests/management") {
      if (!requireAuthentication()) return;
      if (role !== "admin" && role !== "volunteer")
        return send(403, { error: "Forbidden." });
      const page = Number(requestUrl.searchParams.get("page") ?? 1);
      const requestedPageSize = Number(requestUrl.searchParams.get("pageSize") ?? pageSize);
      const status = requestUrl.searchParams.get("status");
      const query = (requestUrl.searchParams.get("q") ?? "").toLocaleLowerCase();
      const requestInfo = { page, pageSize: requestedPageSize, status, query, role };
      listRequests.push(requestInfo);
      if (holdFirstList && requestedPageSize === pageSize) {
        holdFirstList = false;
        firstListStarted.resolve();
        await firstListRelease.promise;
      }
      if (failNextList) {
        failNextList = false;
        return send(503, { error: "Fixture request queue unavailable." });
      }
      const filtered = requests
        .filter((item) => !status || item.status === status)
        .filter((item) =>
          !query ||
          item.recipientName.toLocaleLowerCase().includes(query) ||
          item.hospital.toLocaleLowerCase().includes(query))
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
      const start = (page - 1) * requestedPageSize;
      const items = filtered.slice(start, start + requestedPageSize);
      const visibleItems = items.map((item) => ({
        id: item.id,
        recipientName: item.recipientName,
        bloodGroup: item.bloodGroup,
        districtId: item.districtId,
        locationType: item.locationType,
        upazilaId: item.upazilaId,
        cityCorporationId: item.cityCorporationId,
        neededAt: item.neededAt,
        hospital: item.hospital,
        status: item.status,
        version: item.version,
        createdAt: item.createdAt,
        ...(role === "admin" ? { contactNumber: item.contactNumber } : {}),
        ...(role === "admin" && item.status === "inprogress" ? {
          assignedDonorName: item.assignedDonorName,
          assignedDonorEmail: item.assignedDonorEmail,
          assignedDonorPhoneNumber: item.assignedDonorPhoneNumber,
        } : {}),
      }));
      requestInfo.returnedIds = visibleItems.map((item) => item.id);
      requestInfo.exposesAssignment = visibleItems.some(
        (item) =>
          "assignedDonorId" in item ||
          "assignedDonorName" in item ||
          "assignedDonorEmail" in item ||
          "assignedDonorPhoneNumber" in item,
      );
      return send(200, {
        items: visibleItems,
        page,
        pageSize: requestedPageSize,
        total: filtered.length,
      });
    }
    const mutationMatch = requestUrl.pathname.match(
      /^\/(?:api\/)?donation-requests\/([a-f\d]{24})\/status$/,
    );
    if (mutationMatch && req.method === "PATCH") {
      if (!requireAuthentication()) return;
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const item = requests.find((entry) => entry.id === mutationMatch[1]);
      if (!item) return send(404, { error: "Request not found." });
      const nextStatus = body.status;
      const permitted =
        (role === "admin" && item.status === "pending" && nextStatus === "canceled") ||
        item.status === "inprogress" && ["done", "canceled"].includes(nextStatus);
      if (!permitted || Object.keys(body).length !== 1)
        return send(403, { error: "Forbidden." });
      if (req.headers["if-match"] !== String(item.version))
        return send(409, { error: "Request changed." });
      mutations.push({ role, id: item.id, status: nextStatus, version: item.version });
      if (failNextMutation) {
        failNextMutation = false;
        return send(503, { error: "Fixture request update unavailable." });
      }
      item.status = nextStatus;
      item.version += 1;
      return send(200, { id: item.id, status: item.status, version: item.version });
    }
    return send(404, { error: "Unknown fixture route." });
  });

  return {
    server,
    requests,
    listRequests,
    mutations,
    firstListStarted: firstListStarted.promise,
    releaseFirstList: () => firstListRelease.resolve(),
    setRole(value) { role = value; },
    failNextList() { failNextList = true; },
    failNextMutation() { failNextMutation = true; },
  };
}

function row(page, recipientName) {
  return page.locator("tbody tr").filter({ hasText: recipientName }).first();
}

test("isolated admin and volunteer request queue browser regressions", {
  timeout: 90000,
}, async (t) => {
  const fixture = createFixture();
  fixture.server.listen(43986, "127.0.0.1");
  await once(fixture.server, "listening");
  const fixtureProbe = await fetch(api + "/auth/token", {
    headers: { cookie: sessionCookie },
  });
  assert.equal(fixtureProbe.status, 200, "the synthetic API fixture is reachable");
  t.after(async () => {
    fixture.releaseFirstList();
    await new Promise((resolve, reject) =>
      fixture.server.close((error) => error ? reject(error) : resolve()),
    );
  });

  const child = spawn(process.execPath, [
    "node_modules/next/dist/bin/next", "start", "client", "-p", "33986", "-H", "127.0.0.1",
  ], {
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
      if ((await fetch(origin + "/login")).ok) {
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

  await page.goto(origin + "/dashboard/all-blood-donation-request");
  await page.waitForURL((url) =>
    url.pathname === "/login" &&
    url.searchParams.get("next") === "/dashboard/all-blood-donation-request");

  await context.addCookies([{
    name: "better-auth.session_token",
    value: "fixture-staff-session",
    url: origin,
  }]);
  const tokenProbe = await page.evaluate(async () => {
    const response = await fetch("/api/auth/token");
    return { status: response.status, body: await response.json() };
  });
  assert.deepEqual(
    tokenProbe,
    { status: 200, body: { token: "fixture-staff-token" } },
  );
  await page.goto(origin + "/dashboard");
  assert.equal(
    new URL(page.url()).pathname,
    "/dashboard",
    `Unexpected dashboard destination: ${page.url()}`,
  );
  await page.getByRole("region", { name: "Staff welcome" }).waitFor();
  await page.getByRole("link", { name: "Request management", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/dashboard/all-blood-donation-request");
  await page.getByRole("heading", { name: "All donation requests" }).waitFor();
  await fixture.firstListStarted;
  assert.equal(
    await page.locator('[aria-label="Loading requests"]').count(),
    1,
    `Queue did not show loading rows: ${await page.locator("body").innerText()}; request: ${JSON.stringify(fixture.listRequests[0])}`,
  );
  fixture.releaseFirstList();
  await page.getByText("12 matching requests", { exact: true }).waitFor();
  await page.getByText("Page 1 of 2 · 12 requests", { exact: true }).waitFor();
  await page.getByText("Pending recipient", { exact: true }).waitFor();
  const adminInProgress = row(page, "In-progress recipient");
  await adminInProgress.getByText("Synthetic assigned donor", { exact: true }).waitFor();
  await adminInProgress.getByRole("link", { name: "01712345678" }).waitFor();
  const donorEmail = adminInProgress.getByRole("link", {
    name: "assigned-donor@example.invalid",
  });
  await donorEmail.waitFor();
  assert.equal(await donorEmail.getAttribute("href"), "mailto:assigned-donor@example.invalid");
  await page.getByRole("link", { name: "Request management", exact: true }).waitFor();

  const statusFilters = page.getByRole("group", { name: "Filter requests by status" });
  await statusFilters.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("status").getByText("No requests match this filter.").waitFor();
  await statusFilters.getByRole("button", { name: "All", exact: true }).click();
  await page.getByText("Page 1 of 2 · 12 requests", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByText("Page 2 of 2 · 12 requests", { exact: true }).waitFor();
  await page.getByText("Last page recipient", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Previous" }).click();

  const search = page.getByRole("search");
  await search.getByLabel("Recipient or hospital").fill("Last page");
  await search.getByRole("button", { name: "Search" }).click();
  await page.getByText("1 matching request for “Last page”", { exact: true }).waitFor();
  await page.getByText("Last page recipient", { exact: true }).waitFor();
  await search.getByRole("button", { name: "Clear" }).click();
  await page.getByText("12 matching requests", { exact: true }).waitFor();

  fixture.failNextList();
  await statusFilters.getByRole("button", { name: "Canceled", exact: true }).click();
  await page.getByRole("alert").getByText("Couldn’t load requests.").waitFor();
  await page.getByRole("alert")
    .filter({ hasText: "Couldn’t load requests." })
    .getByRole("button", { name: "Retry" }).click();
  await page.getByRole("status").getByText("No requests match this filter.").waitFor();
  await statusFilters.getByRole("button", { name: "All", exact: true }).click();
  await page.getByText("12 matching requests", { exact: true }).waitFor();

  const pendingRow = row(page, "Pending recipient");
  const iconActions = pendingRow.locator('[aria-label$="request"], [aria-label$="request"]');
  for (const action of await iconActions.all()) {
    assert.equal((await action.textContent())?.trim(), "");
  }
  fixture.failNextMutation();
  page.once("dialog", (dialog) => dialog.accept());
  await pendingRow.getByRole("button", { name: "Cancel Pending recipient's request" }).click();
  await page.locator('[data-toast-kind="error"]')
    .getByText("Couldn’t update the request.").waitFor();
  assert.equal(fixture.requests[0].status, "pending");
  page.once("dialog", (dialog) => dialog.accept());
  await pendingRow.getByRole("button", { name: "Cancel Pending recipient's request" }).click();
  await page.locator('[data-toast-kind="success"]')
    .getByText("Request canceled.").waitFor();
  await page.getByRole("button", { name: "Canceled", exact: true }).waitFor();
  assert.equal(fixture.requests[0].status, "canceled");
  assert.deepEqual(fixture.mutations.slice(-2).map(({ role, status }) => ({ role, status })), [
    { role: "admin", status: "canceled" },
    { role: "admin", status: "canceled" },
  ]);

  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert(
      await page.evaluate(() =>
        globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth),
      `Admin queue overflows at ${width}px`,
    );
    const tableContainer = page.locator("table").locator("xpath=..");
    const bounds = await tableContainer.boundingBox();
    assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1,
      `Admin request table exceeds ${width}px`);
  }

  fixture.setRole("volunteer");
  await page.goto(origin + "/dashboard/all-blood-donation-request");
  await page.waitForURL((url) => url.pathname === "/dashboard/all-blood-donation-request");
  await page.getByRole("heading", { name: "Volunteer request queue" }).waitFor();
  await page.getByText("12 matching requests", { exact: true }).waitFor();
  const volunteerQueueResponse = fixture.listRequests
    .filter((entry) => entry.role === "volunteer" && entry.pageSize === pageSize)
    .at(-1);
  assert(volunteerQueueResponse?.returnedIds.includes(fixture.requests[1].id));
  assert.equal(volunteerQueueResponse.exposesAssignment, false);
  const volunteerPending = row(page, "Pending recipient");
  await volunteerPending.getByRole("link", {
    name: "View Pending recipient's request",
  }).waitFor();
  assert.equal(await volunteerPending.getByRole("button", { name: "Cancel Pending recipient's request" }).count(), 0);
  assert.equal(await volunteerPending.getByRole("link", { name: "Edit Pending recipient's request" }).count(), 0);
  const volunteerInProgress = row(page, "In-progress recipient");
  assert.equal(await volunteerInProgress.getByText("Synthetic assigned donor", { exact: true }).count(), 0);
  assert.equal(await volunteerInProgress.getByText("01712345678", { exact: true }).count(), 0);
  assert.equal(await volunteerInProgress.getByText("assigned-donor@example.invalid", { exact: true }).count(), 0);
  await volunteerInProgress.getByRole("button", {
    name: "Mark In-progress recipient's request done",
  }).waitFor();
  page.once("dialog", (dialog) => dialog.accept());
  await volunteerInProgress.getByRole("button", {
    name: "Mark In-progress recipient's request done",
  }).click();
  await page.locator('[data-toast-kind="success"]')
    .getByText("Request marked done.").waitFor();
  assert.equal(fixture.requests[1].status, "done");
  assert.deepEqual(fixture.mutations.at(-1), {
    role: "volunteer",
    id: fixture.requests[1].id,
    status: "done",
    version: 1,
  });

  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert(
      await page.evaluate(() =>
        globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth),
      `Volunteer queue overflows at ${width}px`,
    );
  }

  fixture.setRole("donor");
  await page.goto(origin + "/dashboard/all-blood-donation-request");
  await page.waitForURL((url) => url.pathname === "/dashboard");
  assert.equal(await page.getByRole("link", { name: "Request management", exact: true }).count(), 0);
});
