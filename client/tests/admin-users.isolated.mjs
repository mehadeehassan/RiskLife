// Run from the root of an isolated production build with the fixture API URL.
import assert from "node:assert/strict";
import process from "node:process";
import { once } from "node:events";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { chromium } from "playwright";

const origin = "http://127.0.0.1:33986";
const api = "http://127.0.0.1:43986/api";
const sessionCookie = "better-auth.session_token=fixture-admin-session";
const fixtureToken = "fixture-admin-token";
const adminId = "000000000000000000000001";
const pageSize = 10;

function account(id, name, role, status = "active") {
  return {
    id: id.toString(16).padStart(24, "0"),
    name,
    email: `account-${id}@example.invalid`,
    image: null,
    role,
    status,
  };
}

const seedUsers = [
  account(1, "Zara Admin", "admin"),
  account(2, "Amina Donor", "donor"),
  account(3, "Bilal Volunteer", "volunteer"),
  account(4, "Cara Admin", "admin"),
  account(5, "Dalia Blocked Donor", "donor", "blocked"),
  account(6, "Emon Blocked Volunteer", "volunteer", "blocked"),
  ...Array.from({ length: 17 }, (_, index) =>
    account(index + 7, `Member ${String(index + 7).padStart(2, "0")}`, "donor"),
  ),
];

function createFixture() {
  const users = seedUsers.map((user) => ({ ...user }));
  const listRequests = [];
  const mutations = [];
  let role = "admin";
  let failNextList = false;
  let failNextStatusMutation = false;
  let forceEmpty = false;
  let holdFirstList = true;
  const firstListStarted = Promise.withResolvers();
  const firstListRelease = Promise.withResolvers();

  const server = createServer(async (req, res) => {
    const requestUrl = new globalThis.URL(req.url ?? "/", "http://fixture");
    const requestOrigin = req.headers.origin;
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "GET, PATCH, OPTIONS");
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
    const isAuthenticated = req.headers.authorization === `Bearer ${fixtureToken}`;

    if (requestUrl.pathname === "/api/auth/token" || requestUrl.pathname === "/auth/token") {
      if (!(req.headers.cookie ?? "").split(/;\s*/).includes(sessionCookie))
        return send(401, { error: "Fixture session required." });
      return send(200, { token: fixtureToken });
    }
    if (requestUrl.pathname === "/api/auth/me" || requestUrl.pathname === "/auth/me") {
      if (!isAuthenticated) return send(401, { error: "Fixture token required." });
      return send(200, {
        id: role === "admin" ? adminId : seedUsers[2].id,
        name: role === "admin" ? "Zara Admin" : "Fixture Volunteer",
        email: "fixture@example.invalid",
        image: null,
        role,
        status: "active",
        bloodGroup: null,
        districtId: null,
        upazilaId: null,
      });
    }
    if (requestUrl.pathname === "/api/dashboard/metrics" || requestUrl.pathname === "/dashboard/metrics") {
      if (!isAuthenticated) return send(401, { error: "Fixture token required." });
      return send(200, {
        role,
        totalRequests: 0,
        activeDonors: 0,
        fundingAvailable: false,
        totalPaidMinor: null,
        uniqueContributors: null,
        fundingEnvironment: null,
        requestCounts: { pending: 0, inprogress: 0, done: 0, canceled: 0 },
        dailyRequests: Array.from({ length: 30 }, (_, index) => ({
          date: `2026-12-${String(index + 1).padStart(2, "0")}`,
          count: 0,
        })),
      });
    }
    if (requestUrl.pathname === "/api/donation-requests/management" ||
        requestUrl.pathname === "/donation-requests/management") {
      if (!isAuthenticated) return send(401, { error: "Fixture token required." });
      return send(200, { items: [], page: 1, pageSize: 3, total: 0 });
    }
    if (requestUrl.pathname === "/api/master-data" || requestUrl.pathname === "/master-data") {
      return send(200, {
        bloodGroups: [{ code: "A_POSITIVE", label: "A+" }],
        districts: [{ code: "1", name: "Test District", nameBn: "Test District" }],
        upazilas: [{ code: "1", name: "Test Area", nameBn: "Test Area", districtId: "1" }],
        cityCorporations: [{
          code: "1", name: "Test City", nameBn: "Test City", districtId: "1",
        }],
      });
    }
    if (requestUrl.pathname === "/api/users" || requestUrl.pathname === "/users") {
      if (!isAuthenticated) return send(401, { error: "Fixture token required." });
      if (role !== "admin") return send(403, { error: "Forbidden." });
      if (req.method === "GET") {
        const page = Number(requestUrl.searchParams.get("page"));
        const requestedSize = Number(requestUrl.searchParams.get("pageSize"));
        const status = requestUrl.searchParams.get("status");
        listRequests.push({ page, pageSize: requestedSize, status });
        if (holdFirstList) {
          holdFirstList = false;
          firstListStarted.resolve();
          await firstListRelease.promise;
        }
        if (failNextList) {
          failNextList = false;
          return send(503, { error: "Fixture account list unavailable." });
        }
        const filtered = forceEmpty
          ? []
          : users.filter((user) => !status || user.status === status);
        const start = (page - 1) * requestedSize;
        return send(200, {
          items: filtered.slice(start, start + requestedSize),
          page,
          pageSize: requestedSize,
          total: filtered.length,
          activeAdminCount: users.filter(
            (user) => user.role === "admin" && user.status === "active",
          ).length,
        });
      }
    }
    const mutationMatch = requestUrl.pathname.match(/^\/(?:api\/)?users\/([a-f\d]{24})\/(role|status)$/);
    if (mutationMatch && req.method === "PATCH") {
      if (!isAuthenticated) return send(401, { error: "Fixture token required." });
      if (role !== "admin") return send(403, { error: "Forbidden." });
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(globalThis.Buffer.concat(chunks).toString("utf8"));
      const [, id, kind] = mutationMatch;
      mutations.push({ id, kind, body });
      const user = users.find((item) => item.id === id);
      if (!user) return send(404, { error: "User not found." });
      if (kind === "status" && failNextStatusMutation) {
        failNextStatusMutation = false;
        return send(409, { error: "Fixture conflict; refresh and try again." });
      }
      if (kind === "role" && Object.keys(body).length === 1 &&
          ["donor", "volunteer", "admin"].includes(body.role)) {
        user.role = body.role;
      } else if (kind === "status" && Object.keys(body).length === 1 &&
          ["active", "blocked"].includes(body.status)) {
        user.status = body.status;
      } else {
        return send(400, { error: "Invalid fixture mutation." });
      }
      const activeAdminCount = users.filter(
        (item) => item.role === "admin" && item.status === "active",
      ).length;
      return send(200, { ...user, activeAdminCount });
    }
    return send(404, { error: "Unknown fixture route." });
  });

  return {
    server,
    users,
    listRequests,
    mutations,
    firstListStarted: firstListStarted.promise,
    releaseFirstList: () => firstListRelease.resolve(),
    setRole(value) { role = value; },
    failNextList() { failNextList = true; },
    failNextStatusMutation() { failNextStatusMutation = true; },
    setForceEmpty(value) { forceEmpty = value; },
  };
}

function visibleNames(page, width) {
  return width < 768
    ? page.locator("article p.font-semibold").allTextContents()
    : page.locator("table tbody tr td:first-child p.font-semibold").allTextContents();
}

function userRow(page, width, name) {
  return width < 768
    ? page.locator("article").filter({ hasText: name })
    : page.locator("table tbody tr").filter({ hasText: name });
}

test("isolated admin user management navigation, filters, paging and actions", {
  timeout: 90000,
}, async (t) => {
  const fixture = createFixture();
  fixture.server.listen(43986, "127.0.0.1");
  await once(fixture.server, "listening");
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
      if ((await globalThis.fetch(origin + "/login")).ok) {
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
    const requestOrigin = new globalThis.URL(route.request().url()).origin;
    return requestOrigin === origin || requestOrigin === new globalThis.URL(api).origin
      ? route.continue()
      : route.abort();
  });

  await page.goto(origin + "/dashboard/all-users");
  await page.waitForURL((url) => url.pathname === "/login" &&
    url.searchParams.get("next") === "/dashboard/all-users");
  await context.addCookies([{
    name: "better-auth.session_token",
    value: "fixture-admin-session",
    url: origin,
  }]);
  await page.goto(origin + "/dashboard");
  await page.getByRole("region", { name: "Staff welcome" }).waitFor();
  assert.match(await page.getByRole("region", { name: "Staff welcome" }).innerText(), /Zara Admin/);
  assert.equal((await page.getByRole("link", { name: "All users", exact: true }).count()), 1);
  await page.getByRole("link", { name: "All users", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/dashboard/all-users");
  await fixture.firstListStarted;
  await page.getByRole("status", { name: "Loading users" }).waitFor();
  fixture.releaseFirstList();

  await page.getByRole("heading", { name: "All users", level: 1 }).waitFor();
  await page.getByText("21 accounts", { exact: true }).waitFor();
  await page.getByText("Page 1 of 3", { exact: true }).waitFor();
  const adminRow = userRow(page, 1440, "Zara Admin");
  await adminRow.getByText("Admin", { exact: true }).waitFor();
  await adminRow.getByText("Active", { exact: true }).waitFor();
  assert.equal(await adminRow.getByText("You (current admin)").count(), 1);
  assert.equal(await adminRow.getByRole("button").count(), 0);

  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert(
      await page.evaluate(() =>
        globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth),
      `document overflow at ${width}px`,
    );
    const mobile = width < 768;
    assert.equal(await page.locator("article").filter({ hasText: "Amina Donor" }).isVisible(), mobile);
    assert.equal(await page.locator("table").isVisible(), !mobile);
    const row = userRow(page, width, "Amina Donor");
    await row.getByText("Donor", { exact: true }).waitFor();
    await row.getByText("Active", { exact: true }).waitFor();
    for (const label of ["Make Volunteer Amina Donor", "Block Amina Donor"]) {
      const button = row.getByRole("button", { name: label, exact: true });
      await button.waitFor({ state: "visible" });
      if (mobile) {
        const bounds = await button.boundingBox();
        assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1,
          `${label} exceeds ${width}px viewport`);
      }
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.getByRole("button", { name: "Blocked", exact: true }).click();
  await page.getByText("2 accounts", { exact: true }).waitFor();
  await page.getByText("Page 1 of 1", { exact: true }).waitFor();
  await page.locator("table").getByText("Dalia Blocked Donor").waitFor();
  await page.locator("table").getByText("Emon Blocked Volunteer").waitFor();
  await page.getByRole("button", { name: "Unblock Dalia Blocked Donor" }).waitFor();

  await page.getByRole("button", { name: "All accounts", exact: true }).click();
  await page.getByText("23 accounts", { exact: true }).waitFor();
  await page.getByText("Page 1 of 3", { exact: true }).waitFor();
  const allPages = [...await visibleNames(page, 1440)];
  assert.deepEqual(allPages, seedUsers.slice(0, pageSize).map((user) => user.name));
  await page.getByRole("button", { name: "Next page" }).click();
  await page.getByText("Page 2 of 3", { exact: true }).waitFor();
  const secondPage = await visibleNames(page, 1440);
  assert.deepEqual(secondPage, seedUsers.slice(10, 20).map((user) => user.name));
  allPages.push(...secondPage);
  await page.getByRole("button", { name: "Next page" }).click();
  await page.getByText("Page 3 of 3", { exact: true }).waitFor();
  const lastPage = await visibleNames(page, 1440);
  assert.deepEqual(lastPage, seedUsers.slice(20).map((user) => user.name));
  allPages.push(...lastPage);
  assert.deepEqual(allPages, seedUsers.map((user) => user.name));
  assert.equal(new Set(allPages).size, seedUsers.length);
  await page.getByRole("button", { name: "Previous page" }).click();
  await page.getByText("Page 2 of 3", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Next page" }).click();
  await page.getByText("Page 3 of 3", { exact: true }).waitFor();

  await page.getByRole("button", { name: "Active", exact: true }).click();
  await page.getByText("Page 1 of 3", { exact: true }).waitFor();
  assert.equal(fixture.listRequests.at(-1)?.page, 1, "changing filters resets pagination");

  fixture.failNextList();
  await page.getByRole("button", { name: "Blocked", exact: true }).click();
  await page.getByRole("alert").getByText("Fixture account list unavailable.").waitFor();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await page.getByText("2 accounts", { exact: true }).waitFor();

  fixture.setForceEmpty(true);
  await page.getByRole("button", { name: "All accounts", exact: true }).click();
  await page.getByText("No accounts found", { exact: true }).waitFor();
  await page.getByText("There are no accounts to display.", { exact: true }).waitFor();
  fixture.setForceEmpty(false);
  await page.getByRole("button", { name: "Active", exact: true }).click();
  await page.locator("table").getByText("Amina Donor").waitFor();

  const donorRow = userRow(page, 1440, "Amina Donor");
  await donorRow.getByRole("button", { name: "Make Volunteer Amina Donor" }).click();
  const roleDialog = page.getByRole("dialog", { name: "Change Amina Donor's role" });
  await roleDialog.waitFor();
  assert.match(await roleDialog.innerText(), /updates the account's permissions/);
  await roleDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await roleDialog.waitFor({ state: "hidden" });
  assert.equal(fixture.mutations.length, 0, "canceling confirmation sends no mutation");

  await donorRow.getByRole("button", { name: "Make Volunteer Amina Donor" }).click();
  await page.getByRole("dialog", { name: "Change Amina Donor's role" })
    .getByRole("button", { name: "Confirm", exact: true }).click();
  await page.locator('[data-toast-kind="success"]').getByText(
    "Amina Donor is now a volunteer.",
  ).waitFor();
  await donorRow.getByText("Volunteer", { exact: true }).waitFor();
  assert.deepEqual(fixture.mutations, [{
    id: seedUsers[1].id,
    kind: "role",
    body: { role: "volunteer" },
  }]);

  fixture.failNextStatusMutation();
  await donorRow.getByRole("button", { name: "Block Amina Donor" }).click();
  const blockDialog = page.getByRole("dialog", { name: "Block Amina Donor" });
  await blockDialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await blockDialog.getByRole("alert")
    .getByText("Fixture conflict; refresh and try again.").waitFor();
  assert.equal(fixture.users.find((user) => user.id === seedUsers[1].id)?.status, "active");
  await blockDialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await page.locator('[data-toast-kind="success"]').getByText(
    "Amina Donor's account is blocked.",
  ).waitFor();
  await page.getByText("20 accounts", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Blocked", exact: true }).click();
  await page.getByText("3 accounts", { exact: true }).waitFor();
  const blockedAmina = userRow(page, 1440, "Amina Donor");
  await blockedAmina.getByText("Blocked", { exact: true }).waitFor();
  await blockedAmina.getByRole("button", { name: "Unblock Amina Donor" }).click();
  const unblockDialog = page.getByRole("dialog", { name: "Unblock Amina Donor" });
  await unblockDialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await page.locator('[data-toast-kind="success"]').getByText(
    "Amina Donor's account is active.",
  ).waitFor();
  await page.getByText("2 accounts", { exact: true }).waitFor();
  assert.equal(fixture.users.find((user) => user.id === seedUsers[1].id)?.status, "active");
  assert.equal(fixture.mutations.length, 4);

  fixture.setRole("volunteer");
  await page.goto(origin + "/dashboard/all-users");
  await page.waitForURL((url) => url.pathname === "/dashboard");
  assert.equal(await page.getByRole("link", { name: "All users", exact: true }).count(), 0);
});
