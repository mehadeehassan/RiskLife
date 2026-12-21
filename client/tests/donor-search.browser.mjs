/* global URL */
import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";

test("public donor directory searches explicitly, filters dependent areas, retries, resets and fits mobile", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  const searches = [];
  let masterReads = 0;
  let mode = "error";
  let release;
  let waitForSearch;
  page.on("pageerror", (error) => errors.push(error.name));
  await page.route("**/api/master-data", async (route) => {
    masterReads++;
    return route.fulfill({
      json: {
        bloodGroups: [
          { code: "A_POSITIVE", label: "A+" },
          { code: "A_NEGATIVE", label: "A-" },
          { code: "B_POSITIVE", label: "B+" },
          { code: "B_NEGATIVE", label: "B-" },
          { code: "AB_POSITIVE", label: "AB+" },
          { code: "AB_NEGATIVE", label: "AB-" },
          { code: "O_POSITIVE", label: "O+" },
          { code: "O_NEGATIVE", label: "O-" },
        ],
        districts: [
          { code: "1", name: "Cumilla", nameBn: "কুমিল্লা" },
          { code: "2", name: "Dhaka", nameBn: "ঢাকা" },
        ],
        upazilas: [
          { code: "11", name: "Debidwar", nameBn: "দেবিদ্বার", districtId: "1" },
          { code: "12", name: "Muradnagar", nameBn: "মুরাদনগর", districtId: "1" },
          { code: "21", name: "Savar", nameBn: "সাভার", districtId: "2" },
        ],
        cityCorporations: [{ code: "1", districtId: "1", name: "Cumilla", nameBn: "কুমিল্লা" }],
      },
    });
  });
  await page.route("**/api/donors?*", async (route) => {
    searches.push(new URL(route.request().url()));
    if (mode === "slow") {
      await new Promise((resolve) => {
        release = resolve;
        waitForSearch?.();
      });
      return route.fulfill({
        status: 503,
        json: { error: "safe failure", detail: "must not render" },
      });
    }
    if (mode === "error")
      return route.fulfill({
        status: 503,
        json: { error: "safe failure", detail: "must not render" },
      });
    if (mode === "empty") return route.fulfill({ json: { items: [], page: 1, pageSize: 10, total: 0 } });
    return route.fulfill({
      json: {
        items: [
          {
            name: "Amina Rahman",
            image: null,
            bloodGroup: "A+",
            districtId: "1",
            upazilaId: "11",
          },
        ],
        page: 1,
        pageSize: 10,
        total: 1,
      },
    });
  });

  await page.goto("http://localhost:3000/search", { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Find a donor near you" }).waitFor();
  await page.getByRole("combobox", { name: "Blood group" }).waitFor();
  await page.getByText(/Search has not been submitted yet/).waitFor();
  assert.equal(await page.locator("form select").count(), 3);
  assert.equal(masterReads, 1);
  assert.equal(searches.length, 0);

  const bloodGroup = page.getByRole("combobox", { name: "Blood group" });
  const district = page.getByRole("combobox", { name: "District" });
  const upazila = page.getByRole("combobox", { name: "Upazila" });
  const searchButton = page.locator('form button[type="submit"]');
  assert.equal(await bloodGroup.locator("option").count(), 9);
  await searchButton.click();
  assert(await page.locator("form select:invalid").count() > 0);
  assert.equal(searches.length, 0);
  assert(await upazila.isDisabled());
  await bloodGroup.selectOption("A+");
  await district.selectOption("1");
  assert.deepEqual(await upazila.locator("option").allTextContents(), [
    "Select upazila",
    "Debidwar",
    "Muradnagar",
  ]);
  await upazila.selectOption("11");
  await district.selectOption("2");
  assert.equal(await upazila.inputValue(), "");
  assert.deepEqual(await upazila.locator("option").allTextContents(), ["Select upazila", "Savar"]);
  assert.equal(searches.length, 0);
  await district.selectOption("1");
  await upazila.selectOption("11");
  assert.equal(searches.length, 0);

  mode = "slow";
  let signalRequest;
  const pendingSearch = new Promise((resolve) => {
    signalRequest = resolve;
  });
  waitForSearch = signalRequest;
  await searchButton.click();
  await pendingSearch;
  await page.getByText("Searching for matching donors…").waitFor();
  assert(await searchButton.isDisabled());
  assert.equal(searches.length, 1);
  assert.deepEqual(Object.fromEntries(searches[0].searchParams), {
    bloodGroup: "A+",
    districtId: "1",
    upazilaId: "11",
    page: "1",
    pageSize: "10",
  });
  release();
  await page
    .locator('[data-slot="card"][role="alert"]')
    .filter({ hasText: "couldn’t load donor results" })
    .waitFor();
  await page
    .locator('[data-toast-kind="error"]')
    .filter({ hasText: "couldn’t load donor results" })
    .waitFor();
  assert.equal(await page.getByText("must not render").count(), 0);

  mode = "success";
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("heading", { name: "1 donor found" }).waitFor();
  const card = page.getByTestId("donor-card");
  await card.getByRole("heading", { name: "Amina Rahman" }).waitFor();
  await card.getByText("A+").waitFor();
  await card.getByText("Cumilla").waitFor();
  await card.getByText("Debidwar").waitFor();
  assert.equal(await card.getByRole("link").count(), 0);
  assert.equal(await page.getByText(/private@example/).count(), 0);

  mode = "empty";
  await bloodGroup.selectOption("O-");
  assert.equal(await page.getByTestId("donor-card").count(), 0);
  assert.equal(searches.length, 2);
  await searchButton.click();
  await page.getByRole("heading", { name: "No matching donors found" }).waitFor();
  assert.equal(searches.length, 3);

  await page.getByRole("button", { name: "Reset" }).click();
  assert.equal(await bloodGroup.inputValue(), "");
  assert.equal(await district.inputValue(), "");
  assert.equal(await upazila.inputValue(), "");
  await page.getByText(/Search has not been submitted yet/).waitFor();
  assert.equal(searches.length, 3);
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
      ),
      `search page overflow at ${width}px`,
    );
    assert(await searchButton.isVisible());
    assert(await bloodGroup.isVisible());
    assert(await district.isVisible());
    assert(await upazila.isVisible());
  }
  assert.deepEqual(errors, []);
});
