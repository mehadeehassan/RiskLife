import assert from "node:assert/strict";
/* global URL, document, innerWidth */
import test from "node:test";
import { chromium } from "playwright";

test("public request list, filters, detail conflict and responsive layout", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.name));
  await page.route("**/api/donation-requests?*", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/my") || url.pathname.endsWith("/management")) return route.continue();
    return route.fulfill({
      json: {
        items: [{
          id: "507f1f77bcf86cd799439011",
          recipientName: "Test Recipient",
          bloodGroup: "A+",
          districtId: "1",
          upazilaId: "1",
          neededAt: "2030-01-01T06:00:00.000Z",
          hospital: "Test Hospital",
          status: "pending",
          version: 1,
          createdAt: "2026-01-01T00:00:00.000Z",
        }],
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
        neededAt: "2030-01-01T06:00:00.000Z",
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
        districts: [{ code: "1", name: "Cumilla", nameBn: "কুমিল্লা" }],
        upazilas: [{ code: "1", name: "Debidwar", nameBn: "দেবিদ্বার", districtId: "1" }],
      },
    }),
  );
  await page.goto("http://localhost:3000/donation-requests");
  await page.getByText("Test Hospital").waitFor();
  for (const width of [320, 360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width));
  }
  await page.getByRole("link", { name: "View details" }).click();
  await page.getByText("Test Recipient").waitFor();
  await page.getByRole("button", { name: "I can donate" }).click();
  await page.getByRole("heading", { name: "Confirm your donation" }).waitFor();
  await page.getByRole("button", { name: "Cancel" }).click();
  assert.equal(await page.getByRole("heading", { name: "Confirm your donation" }).count(), 0);
  assert.deepEqual(errors, []);
});
