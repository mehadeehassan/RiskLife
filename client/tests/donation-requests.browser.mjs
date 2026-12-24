import assert from "node:assert/strict";
/* global URL, document, getComputedStyle, history, innerWidth */
import test from "node:test";
import { chromium } from "playwright";

test("public request list, filters, detail conflict and responsive layout", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({
    timezoneId: "America/Los_Angeles",
    reducedMotion: "no-preference",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const errors = [];
  const listQueries = [];
  page.on("pageerror", (error) => errors.push(error.name));
  await page.route("**/api/donation-requests?*", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/my") || url.pathname.endsWith("/management")) return route.continue();
    listQueries.push(url.searchParams.toString());
    return route.fulfill({
      json: {
        items: [
          {
            id: "507f1f77bcf86cd799439011",
            recipientName: "Test Recipient",
            bloodGroup: "A+",
            districtId: "1",
            locationType: "upazila",
            upazilaId: "1",
            cityCorporationId: null,
            neededAt: "2030-01-01T16:00:00.000Z",
            hospital: "Test Hospital",
            status: "pending",
            version: 1,
            createdAt: "2026-01-01T00:00:00.000Z",
          },
          {
            id: "507f1f77bcf86cd799439012",
            recipientName: "City Recipient",
            bloodGroup: "B+",
            districtId: "47",
            locationType: "cityCorporation",
            upazilaId: null,
            cityCorporationId: "4",
            neededAt: "2030-01-01T16:00:00.000Z",
            hospital: "City Hospital",
            status: "pending",
            version: 1,
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        ],
        page: 1,
        pageSize: 10,
        total: 1,
      },
    });
  });
  await page.route("**/api/donation-requests/507f1f77bcf86cd799439011", (route) =>
    route.fulfill({
      json: {
        id: "507f1f77bcf86cd799439011",
        recipientName: "Test Recipient",
        bloodGroup: "A+",
        districtId: "1",
        upazilaId: "1",
        neededAt: "2030-01-01T16:00:00.000Z",
        hospital: "Test Hospital",
        status: "pending",
        version: 1,
      },
    }),
  );
  await page.route("**/api/master-data", (route) =>
    route.fulfill({
      json: {
        bloodGroups: [{ code: "A_POSITIVE", label: "A+" }],
        districts: [
          { code: "1", name: "Cumilla", nameBn: "কুমিল্লা" },
          { code: "47", name: "Dhaka", nameBn: "ঢাকা" },
        ],
        upazilas: [
          { code: "1", name: "Debidwar", nameBn: "দেবিদ্বার", districtId: "1" },
          { code: "365", name: "Savar", nameBn: "সাভার", districtId: "47" },
        ],
        cityCorporations: [
          { code: "3", name: "Cumilla City Corporation", nameBn: "কুমিল্লা সিটি কর্পোরেশন", districtId: "1" },
          { code: "4", name: "Dhaka South City Corporation", nameBn: "ঢাকা দক্ষিণ সিটি কর্পোরেশন", districtId: "47" },
        ],
      },
    }),
  );
  await page.goto("http://localhost:3000/donation-requests");
  await page.getByText("Test Hospital").waitFor();
  await page.getByText("1 Jan 2030, 10:00 PM Bangladesh time").first().waitFor();
  const listGlow = page.locator("[data-request-ambient-glow]").first();
  assert.notEqual(
    await listGlow.evaluate((element) => getComputedStyle(element).animationName),
    "none",
  );
  const requestCard = page.locator('[data-slot="card"]').filter({ hasText: "Test Recipient" });
  await requestCard.hover();
  assert.notEqual(
    await requestCard.evaluate((element) => getComputedStyle(element).translate),
    "none",
  );
  const backToHome = page.getByRole("link", { name: "Back to Home" });
  assert.equal(await backToHome.getAttribute("href"), "/");
  await page.getByText("Dhaka South City Corporation").waitFor();
  for (const width of [320, 360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width));
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(
    await listGlow.evaluate((element) => getComputedStyle(element).animationName),
    "none",
  );
  assert.equal(
    await requestCard.evaluate((element) => getComputedStyle(element).transitionDuration),
    "0s",
  );
  assert.equal(
    await requestCard.evaluate((element) => getComputedStyle(element).translate),
    "none",
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const district = page.locator('select[name="districtId"]');
  const locationType = page.locator('select[name="locationType"]');
  const upazila = page.locator('select[name="upazilaId"]');
  await district.selectOption("47");
  await locationType.selectOption("upazila");
  await upazila.selectOption("365");
  await district.selectOption("1");
  assert.equal(await locationType.inputValue(), "");
  assert.equal(await upazila.inputValue(), "");
  const cityFilterResponse = page.waitForResponse((response) => {
    const query = new URL(response.url()).searchParams;
    return query.get("locationType") === "cityCorporation" &&
      query.get("cityCorporationId") === "3";
  });
  await locationType.selectOption("cityCorporation");
  await page.locator('select[name="cityCorporationId"]').selectOption("3");
  await cityFilterResponse;
  assert(
    listQueries.some(
      (query) =>
        query.includes("locationType=cityCorporation") &&
        query.includes("cityCorporationId=3"),
    ),
  );
  await page.locator('a[href="/donation-requests/507f1f77bcf86cd799439011"]').click();
  await page.waitForURL((url) => url.pathname === "/donation-requests/507f1f77bcf86cd799439011");
  await page.getByRole("heading", { name: "Test Recipient", level: 1 }).waitFor();
  await page.getByText("1 Jan 2030, 10:00 PM Bangladesh time").first().waitFor();
  assert.equal(await page.getByRole("link", { name: "Back to Home" }).getAttribute("href"), "/");
  assert.equal(await page.locator("[data-back-to-home-container]").count(), 1);
  assert.equal(
    await page.locator("[data-back-to-home-container]").evaluate((element) =>
      Boolean(element.closest('[data-slot="card"]')),
    ),
    true,
  );
  const donateAction = page.locator("[data-request-donate-action]");
  assert.equal(await donateAction.locator("a").count(), 1);
  assert.equal(
    await donateAction.locator("a").evaluate((element) =>
      Boolean(element.closest('[data-slot="card"]')),
    ),
    true,
  );
  const detailGlow = page.locator("[data-request-ambient-glow]").first();
  assert.notEqual(
    await detailGlow.evaluate((element) => getComputedStyle(element).animationName),
    "none",
  );
  const directions = page.getByRole("link", { name: "Get directions" });
  await directions.waitFor();
  const directionsUrl = new URL(await directions.getAttribute("href"));
  assert.equal(directionsUrl.hostname, "www.google.com");
  assert.equal(
    directionsUrl.searchParams.get("destination"),
    "Test Hospital, Debidwar, Cumilla",
  );
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `detail page overflow at ${width}px`,
    );
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(
    await detailGlow.evaluate((element) => getComputedStyle(element).animationName),
    "none",
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  assert.equal(await page.getByRole("link", { name: "Log in to donate" }).getAttribute("href"),
    "/login?next=/donation-requests/507f1f77bcf86cd799439011");
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.deepEqual(errors, []);
});

test("request list Back to Home supports direct entry and same-origin history", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(10000);

  await page.goto("http://localhost:3000/donation-requests", {
    waitUntil: "domcontentloaded",
  });
  const directBack = page.getByRole("link", { name: "Back to Home" });
  assert.equal(await directBack.getAttribute("href"), "/");
  await directBack.click();
  await page.getByRole("heading", { name: "Every type matters." }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/");

  await page.goto("http://localhost:3000/donation-requests", {
    waitUntil: "domcontentloaded",
  });
  await page.waitForURL((url) => url.pathname === "/donation-requests", {
    waitUntil: "commit",
    timeout: 10000,
  });
  await page.locator('select[name="districtId"]').waitFor();
  const historyBeforeBack = await page.evaluate(() => ({
    length: history.length,
    referrer: document.referrer,
    nextAppEntry: history.state?.__NA === true,
  }));
  assert(historyBeforeBack.length > 2);
  if (historyBeforeBack.referrer)
    assert.equal(new URL(historyBeforeBack.referrer).origin, "http://localhost:3000");
  else assert.equal(historyBeforeBack.nextAppEntry, true);
  const previousBack = page.getByRole("link", { name: "Back to Home" });
  await previousBack.click();
  await page.getByRole("heading", { name: "Every type matters." }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/");
  assert.equal(await page.evaluate(() => history.length), historyBeforeBack.length);
});

test("a competing claim closes the dialog and refreshes stale access", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 750 } });
  page.setDefaultTimeout(12000);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const id = "507f1f77bcf86cd799439011";
  const path = "/donation-requests/" + id;
  let submissions = 0;
  await page.route("**/api/auth/token", (route) => route.fulfill({ json: { token: "test-only" } }));
  await page.route("**/api/auth/me", (route) => route.fulfill({
    json: {
      id: "fixture",
      name: "Fixture",
      email: "fixture@example.invalid",
      phoneNumber: "01712345678",
      role: "donor",
      status: "active",
    },
  }));
  await page.route("**/api" + path, (route) => submissions
    ? route.fulfill({ status: 403, json: {} })
    : route.fulfill({ json: {
        id, status: "pending", canClaim: true, version: 3, districtId: "1", upazilaId: "1",
        hospital: "Hospital", recipientName: "Recipient", bloodGroup: "A+",
      } }));
  await page.route("**/api" + path + "/confirm", (route) => {
    submissions++;
    assert.deepEqual(route.request().postDataJSON(), {});
    assert.equal(route.request().headers()["if-match"], "3");
    return route.fulfill({ status: 409, json: { code: "CLAIM_CONFLICT" } });
  });
  await page.goto("http://localhost:3000" + path, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "I can donate" }).waitFor();
  assert.equal(await page.locator("[data-request-donate-action] button").count(), 1);
  await page.getByRole("button", { name: "I can donate" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  const mobile = dialog.getByLabel("Donor mobile number");
  assert.equal(await mobile.inputValue(), "01712345678");
  assert.equal(await mobile.isEditable(), false);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole("button", { name: "Confirm Donation" }).click();
  await page
    .locator('[data-toast-kind="warning"]')
    .filter({ hasText: "already claimed" })
    .waitFor();
  await page.getByRole("alert").filter({ hasText: "no longer available" }).waitFor();
  assert.equal(submissions, 1);
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.equal(await page.getByRole("button", { name: "I can donate" }).count(), 0);
});

test("donor without a saved phone may confirm and is offered optional profile access", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const id = "507f1f77bcf86cd799439012";
  let claims = 0;
  await page.route("**/api/auth/token", (route) =>
    route.fulfill({ json: { token: "test-only" } }),
  );
  await page.route("**/api/auth/me", (route) => route.fulfill({
    json: {
      id: "fixture",
      name: "Fixture",
      email: "fixture@example.invalid",
      phoneNumber: null,
      role: "donor",
      status: "active",
    },
  }));
  await page.route("**/api/donation-requests/" + id, (route) => route.fulfill({
    json: {
      id,
      recipientName: "Recipient",
      bloodGroup: "A+",
      districtId: "1",
      locationType: "upazila",
      upazilaId: "1",
      cityCorporationId: null,
      neededAt: null,
      hospital: "Hospital",
      status: "pending",
      version: 1,
      canClaim: true,
    },
  }));
  page.on("request", (request) => {
    if (request.url().endsWith("/confirm")) claims++;
  });
  await page.goto("http://localhost:3000/donation-requests/" + id, {
    waitUntil: "domcontentloaded",
  });
  await page.getByRole("button", { name: "I can donate" }).click();
  const dialog = page.getByRole("dialog", { name: "Confirm your donation" });
  await dialog.waitFor();
  assert.equal(await dialog.getByLabel("Donor mobile number").inputValue(), "Not provided");
  assert.equal(
    await dialog.getByRole("link", { name: "Add a mobile number in Profile (optional)" }).getAttribute("href"),
    "/dashboard/profile",
  );
  assert.equal(claims, 0);
});
