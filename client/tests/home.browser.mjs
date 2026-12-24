/* global URL */
import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";

test("guest home, responsive navigation, public feed and retry", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ timezoneId: "America/Los_Angeles" });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.name));
  let release;
  const ready = new Promise((resolve) => {
    release = resolve;
  });
  let mode = "empty";
  await page.route("**/api/donation-requests/featured", async (route) => {
    const headers = { "access-control-allow-origin": "http://localhost:3000" };

    if (mode === "empty") {
      await ready;
      return route.fulfill({ headers, json: { items: [] } });
    }
    if (mode === "error") return route.fulfill({ headers, status: 503, json: {} });
    return route.fulfill({
      headers,
      json: {
        items: [
          {
            id: "507f1f77bcf86cd799439011",
            recipientName: "Featured Recipient",
            districtId: "1",
            upazilaId: "1",
            bloodGroup: "B+",
            neededAt: "2030-05-15T06:00:00Z",
            status: "pending",
            hospital: "Test hospital",
            description: "Example public note",
          },
        ],
      },
    });
  });
  await page.route("**/api/donation-requests/507f1f77bcf86cd799439011", (route) =>
    route.fulfill({
      json: {
        id: "507f1f77bcf86cd799439011",
        recipientName: "Featured Recipient",
        bloodGroup: "B+",
        districtId: "1",
        locationType: "upazila",
        upazilaId: "1",
        cityCorporationId: null,
        neededAt: "2030-05-15T06:00:00Z",
        hospital: "Test hospital",
        status: "pending",
        version: 1,
      },
    }),
  );
  await page.goto("http://localhost:3000/");
  const primaryLinks = page.locator('header [data-testid="primary-navigation"]').getByRole("link");
  const footer = page.getByRole("contentinfo");
  const footerEmail = footer.getByRole("link", {
    name: "Email RiskLife at mehedi19999@gmail.com",
  });
  await footerEmail.waitFor();
  assert.equal(await footerEmail.getAttribute("href"), "mailto:mehedi19999@gmail.com");
  assert.equal((await footerEmail.innerText()).trim(), "");
  assert.equal(await footerEmail.locator("svg").count(), 1);
  assert.equal((await footer.innerText()).includes("mehedi19999@gmail.com"), false);
  for (const name of ["X", "Facebook", "LinkedIn", "Instagram"]) {
    assert.equal(await footer.getByRole("link", { name: `RiskLife on ${name}` }).count(), 1);
  }
  assert.deepEqual(
    await primaryLinks.evaluateAll((links) =>
      links.map((link) => ({
        label: link.textContent?.trim(),
        href: link.getAttribute("href"),
        current: link.getAttribute("aria-current"),
      })),
    ),
    [
      { label: "Home", href: "/", current: "page" },
      { label: "Find Donor", href: "/search", current: null },
      {
        label: "Donation Requests",
        href: "/donation-requests",
        current: null,
      },
      { label: "Funding", href: "/funding", current: null },
      {
        label: "Create Request",
        href: "/dashboard/create-donation-request",
        current: null,
      },
    ],
  );
  assert.equal(
    await page.getByRole("link", { name: /Search donors/ }).getAttribute("href"),
    "/search",
  );
  const hero = page.getByTestId("homepage-donor-visual");
  const portrait = hero.getByRole("img", { name: "A donor receiving care in a community clinic." });
  const portraitLoaded = await portrait.evaluate(async (image) => {
    await image.decode();
    return image.naturalWidth > 0;
  });
  assert(portraitLoaded);
  await hero.getByText("Care travels through a community.").waitFor();
  await page.getByText(/Loading donation requests/).waitFor();
  release();
  await page.getByText(/No pending requests/).waitFor();
  await page.locator("#groups button").first().waitFor();
  assert.equal(await page.locator("#groups button").count(), 8);
  const group = page.getByRole("button", { name: "AB+", exact: true });
  await group.focus();
  await page.keyboard.press("Enter");
  await page.getByText("No featured AB+ requests").waitFor();
  await page.getByRole("button", { name: "Clear AB+ filter" }).click();
  for (const width of [320, 360, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const fits = async () =>
      assert(
        await page.evaluate(
          () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
        ),
        String(width),
      );
    await fits();
    if (width < 1024) {
      await page.getByRole("button", { name: "Open menu" }).click();
      await fits();
    }
    assert.equal(await primaryLinks.count(), 5);
    for (const link of await primaryLinks.all()) assert(await link.isVisible());
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(
      await hero
        .locator("svg circle")
        .first()
        .evaluate((element) => globalThis.getComputedStyle(element).animationName),
      "none",
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
    for (const href of ["/login", "/register"])
      assert(await page.locator('header a[href="' + href + '"]').isVisible());
    assert.equal(await page.locator('header a[href="/dashboard"]').count(), 0);
    await page.locator('header a[href="/search"]').click();
    await page.waitForURL("**/search");
    await page.getByRole("heading", { name: "Find a donor near you" }).waitFor();
    assert.equal(
      await page.locator('header a[href="/search"]').getAttribute("aria-current"),
      "page",
    );
    await page.goto("http://localhost:3000/");
    if (width < 1024) assert(await page.getByRole("button", { name: "Open menu" }).isVisible());
    assert(await page.locator("footer").isVisible());
  }
  mode = "error";
  await page.reload();
  await page.getByText(/couldn’t load/).waitFor();
  mode = "ready";
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByText("Test hospital").waitFor();
  assert.match(await page.locator("#requests").innerText(), /Debidwar, Cumilla/);
  assert.match(await page.locator("time").innerText(), /15 May 2030, 12:00 PM BD time/);
  const featuredLink = page.getByRole("link", {
    name: "View details for Featured Recipient's B+ request",
  });
  assert.equal(await featuredLink.getAttribute("href"), "/donation-requests/507f1f77bcf86cd799439011");
  await Promise.all([
    page.waitForURL("**/donation-requests/507f1f77bcf86cd799439011"),
    featuredLink.click(),
  ]);
  await page.getByRole("heading", { name: "Featured Recipient" }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/donation-requests/507f1f77bcf86cd799439011");
  await page.goto("http://localhost:3000/");
  const searchDonors = page.getByRole("link", { name: /Search donors/ });
  assert.equal(await searchDonors.getAttribute("href"), "/search");
  await Promise.all([page.waitForURL("**/search"), searchDonors.click()]);
  await page.getByRole("heading", { name: "Find a donor near you" }).waitFor();
  assert.deepEqual(errors, []);
});
