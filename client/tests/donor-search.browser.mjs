/* global URL, document, getComputedStyle, Node, window */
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
  const matchingDonors = Array.from({ length: 21 }, (_, index) => ({
    name: `Amina Donor ${String(index + 1).padStart(2, "0")}`,
    image: null,
    bloodGroup: "A+",
    districtId: "1",
    upazilaId: "11",
  }));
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
        districts: Array.from({ length: 64 }, (_, index) => ({
          code: String(index + 1),
          name:
            index === 0
              ? "Cumilla"
              : index === 1
                ? "Dhaka"
                : `District ${index + 1}`,
          nameBn:
            index === 0
              ? "কুমিল্লা"
              : index === 1
                ? "ঢাকা"
                : `District ${index + 1}`,
        })),
        upazilas: [
          ...Array.from({ length: 64 }, (_, index) => ({
            code: String(index + 1),
            name:
              index + 1 === 11
                ? "Debidwar"
                : `Area ${index + 1}`,
            nameBn:
              index + 1 === 11
                ? "দেবিদ্বার"
                : `Area ${index + 1}`,
            districtId: "1",
          })),
          { code: "101", name: "Savar", nameBn: "সাভার", districtId: "2" },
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
    if (mode === "pages") {
      const page = Number(searches.at(-1).searchParams.get("page"));
      const pageSize = Number(searches.at(-1).searchParams.get("pageSize"));
      return route.fulfill({
        json: {
          items: matchingDonors.slice((page - 1) * pageSize, page * pageSize),
          page,
          pageSize,
          total: matchingDonors.length,
        },
      });
    }
    return route.fulfill({
      json: {
        items: [matchingDonors[0]],
        page: 1,
        pageSize: 10,
        total: 1,
      },
    });
  });

  await page.goto("http://localhost:3000/search", { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Find a donor near you" }).waitFor();
  assert.equal(
    await page.locator('header a[href="/search"]').getAttribute("aria-current"),
    "page",
  );
  await page.getByRole("combobox", { name: "Blood group" }).waitFor();
  await page.getByText(/Search has not been submitted yet/).waitFor();
  assert.equal(await page.locator("form select").count(), 3);
  assert.equal(masterReads, 1);
  assert.equal(searches.length, 0);
  await page.setViewportSize({ width: 1440, height: 900 });
  const footer = page.getByRole("contentinfo");
  await footer.waitFor();
  const layout = await page.evaluate(() => {
    const main = document.querySelector("main");
    const footerElement = document.querySelector("footer");
    return {
      mainFlexGrow: main ? getComputedStyle(main).flexGrow : "",
      footerAfterMain:
        !!main &&
        !!footerElement &&
        !!(main.compareDocumentPosition(footerElement) & Node.DOCUMENT_POSITION_FOLLOWING),
    };
  });
  assert.equal(layout.mainFlexGrow, "1");
  assert(layout.footerAfterMain);

  const bloodGroup = page.getByRole("combobox", { name: "Blood group" });
  const district = page.getByRole("combobox", { name: "District" });
  const upazila = page.getByRole("combobox", { name: "Upazila" });
  const bloodGroupNative = page.locator('form select[name="bloodGroup"]');
  const districtNative = page.locator('form select[name="districtId"]');
  const upazilaNative = page.locator('form select[name="upazilaId"]');
  const searchButton = page.locator("main form").locator('button[type="submit"]');
  const [bloodGroupStyle, districtStyle] = await Promise.all([
    bloodGroup.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        backgroundColor: style.backgroundColor,
        borderColor: style.borderColor,
        borderRadius: style.borderRadius,
      };
    }),
    district.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        backgroundColor: style.backgroundColor,
        borderColor: style.borderColor,
        borderRadius: style.borderRadius,
      };
    }),
  ]);
  assert.deepEqual(bloodGroupStyle, districtStyle);
  assert.equal(await bloodGroupNative.locator("option").count(), 9);
  await searchButton.click();
  assert(await page.locator("form select:invalid").count() > 0);
  assert.equal(searches.length, 0);
  assert(await upazila.isDisabled());
  await bloodGroup.click();
  await page
    .getByRole("listbox", { name: "Blood group options" })
    .getByRole("option", { name: "A+", exact: true })
    .click();
  assert.equal(await bloodGroupNative.inputValue(), "A+");
  await bloodGroup.click();
  const selectedBloodGroup = page
    .getByRole("listbox", { name: "Blood group options" })
    .getByRole("option", { name: "A+", exact: true });
  assert.equal(await selectedBloodGroup.getAttribute("aria-selected"), "true");
  assert.equal(await selectedBloodGroup.evaluate(
    (option) => getComputedStyle(option).fontWeight,
  ), "600");
  await page.keyboard.press("Escape");

  async function assertCustomOnly(trigger, triggerId) {
    const labelTarget = page.locator(`label[for="${triggerId}"]`);
    assert.equal(await labelTarget.getAttribute("for"), triggerId);
    assert.equal(await trigger.getAttribute("id"), triggerId);
    await labelTarget.click({ position: { x: 8, y: 8 } });
    assert.equal(await page.getByRole("listbox").count(), 1);
    assert.equal(
      await page.evaluate(() => document.activeElement?.id),
      triggerId,
    );
    assert.equal(await page.locator(`select#${triggerId}-native`).evaluate(
      (select) => select === document.activeElement,
    ), false);
    await page.keyboard.press("Escape");
    await trigger.click({ position: { x: 10, y: 10 } });
    assert.equal(await page.getByRole("listbox").count(), 1);
    assert.equal(
      await page.evaluate(() => document.activeElement?.id),
      triggerId,
    );
    await page.keyboard.press("Escape");
    await trigger.click();
    assert.equal(await page.getByRole("listbox").count(), 1);
    assert.equal(
      await page.evaluate(() => document.activeElement?.id),
      triggerId,
    );
    await page.keyboard.press("Escape");
    assert.equal(await page.getByRole("listbox").count(), 0);
  }

  await assertCustomOnly(district, "district-trigger");
  await districtNative.selectOption("1");
  const upazilaOptions = await upazilaNative.locator("option").allTextContents();
  assert.equal(upazilaOptions.length, 65);
  assert.equal(upazilaOptions[1], "Area 1");
  assert.equal(upazilaOptions.at(-1), "Area 64");
  await upazilaNative.selectOption("11");
  await districtNative.selectOption("2");
  assert.equal(await upazilaNative.inputValue(), "");
  assert.deepEqual(await upazilaNative.locator("option").allTextContents(), [
    "Select upazila",
    "Savar",
  ]);
  assert.equal(searches.length, 0);
  await assertCustomOnly(upazila, "upazila-trigger");
  await districtNative.selectOption("1");
  await upazilaNative.selectOption("11");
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

  mode = "pages";
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("heading", { name: "21 donors found" }).waitFor();
  await page.getByText("Showing 1–10 of 21").waitFor();
  await page.getByText("Page 1 of 3").waitFor();
  assert(await page.getByRole("button", { name: "Previous" }).isDisabled());
  assert(await page.getByRole("button", { name: "Next", exact: true }).isEnabled());
  const card = page.getByTestId("donor-card").first();
  await card.getByRole("heading", { name: "Amina Donor 01" }).waitFor();
  await card.getByText("A+").waitFor();
  await card.getByText("Cumilla").waitFor();
  await card.getByText("Debidwar").waitFor();
  assert.equal(await card.getByRole("link").count(), 0);
  assert.equal(await page.getByText(/private@example/).count(), 0);

  const pageNames = [];
  pageNames.push(
    await page.locator('[data-testid="donor-card"] h3').allTextContents(),
  );
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByText("Page 2 of 3").waitFor();
  await page.getByText("Showing 11–20 of 21").waitFor();
  pageNames.push(
    await page.locator('[data-testid="donor-card"] h3').allTextContents(),
  );
  assert.equal(searches.at(-1).searchParams.get("page"), "2");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByText("Page 3 of 3").waitFor();
  await page.getByText("Showing 21–21 of 21").waitFor();
  assert(await page.getByRole("button", { name: "Next", exact: true }).isDisabled());
  pageNames.push(
    await page.locator('[data-testid="donor-card"] h3').allTextContents(),
  );
  assert.equal(searches.at(-1).searchParams.get("page"), "3");
  assert.deepEqual(
    pageNames.flat(),
    matchingDonors.map(({ name }) => name),
  );
  assert.equal(new Set(pageNames.flat()).size, matchingDonors.length);

  await page.getByRole("button", { name: "Previous" }).click();
  await page.getByText("Page 2 of 3").waitFor();
  assert.deepEqual(
    await page.locator('[data-testid="donor-card"] h3').allTextContents(),
    pageNames[1],
  );

  await page.evaluate(() => {
    window.__risklifePrintCalled = false;
    window.print = () => {
      window.__risklifePrintCalled = true;
    };
  });
  await page.getByRole("button", { name: "Print / Save PDF" }).click();
  await page.waitForFunction(() => window.__risklifePrintCalled === true);
  assert.equal(
    await page.locator("#donor-print-results tbody tr").count(),
    matchingDonors.length,
  );
  assert.equal(searches.at(-1).searchParams.get("pageSize"), "50");
  assert.equal(searches.at(-1).searchParams.get("bloodGroup"), "A+");
  assert.equal(searches.at(-1).searchParams.get("districtId"), "1");
  assert.equal(searches.at(-1).searchParams.get("upazilaId"), "11");

  mode = "empty";
  await bloodGroupNative.selectOption("O-");
  assert.equal(await page.getByTestId("donor-card").count(), 0);
  assert.equal(await page.getByRole("navigation", { name: "Donor result pages" }).count(), 0);
  assert.equal(searches.length, 6);
  await searchButton.click();
  await page.getByRole("heading", { name: "No matching donors found" }).waitFor();
  assert.equal(searches.length, 7);
  assert.equal(searches.at(-1).searchParams.get("page"), "1");
  assert.equal(searches.at(-1).searchParams.get("bloodGroup"), "O-");

  await page.getByRole("button", { name: "Reset" }).click();
  assert.equal(await bloodGroupNative.inputValue(), "");
  assert.equal(await districtNative.inputValue(), "");
  assert.equal(await upazilaNative.inputValue(), "");
  await page.getByText(/Search has not been submitted yet/).waitFor();
  assert.equal(searches.length, 7);
  await page.setViewportSize({ width: 320, height: 500 });
  await district.evaluate((button) => button.scrollIntoView({ block: "end" }));
  const triggerBounds = await district.boundingBox();
  assert(triggerBounds);
  await district.click();
  const districtMenu = page.getByRole("listbox", { name: "District options" });
  await districtMenu.waitFor({ state: "visible" });
  const districtBounds = await districtMenu.boundingBox();
  assert(districtBounds);
  assert(districtBounds.x >= 0);
  assert(districtBounds.x + districtBounds.width <= 320);
  assert(districtBounds.y >= 0);
  assert(districtBounds.y + districtBounds.height <= 500);
  assert(districtBounds.height <= 280);
  assert(
    districtBounds.y + districtBounds.height <= triggerBounds.y,
    "District menu should open above when the trigger is near the viewport bottom",
  );
  assert(
    await districtMenu.evaluate(
      (menu) => menu.scrollHeight > menu.clientHeight,
    ),
    "District menu should scroll internally",
  );
  await page.evaluate(() => globalThis.scrollBy(0, 120));
  await page.waitForTimeout(50);
  const scrolledBounds = await districtMenu.boundingBox();
  assert(scrolledBounds);
  assert(scrolledBounds.x >= 0 && scrolledBounds.x + scrolledBounds.width <= 320);
  assert(scrolledBounds.y >= 0 && scrolledBounds.y + scrolledBounds.height <= 500);
  await districtMenu.getByRole("option", { name: "Cumilla" }).click();
  assert.equal(await districtNative.inputValue(), "1");
  await district.press("ArrowDown");
  await district.press("Enter");
  assert.equal(await districtNative.inputValue(), "2");
  await districtNative.selectOption("1");
  await upazila.click();
  const upazilaMenu = page.getByRole("listbox", { name: "Upazila options" });
  await upazilaMenu.waitFor({ state: "visible" });
  const upazilaBounds = await upazilaMenu.boundingBox();
  assert(upazilaBounds);
  assert(upazilaBounds.x >= 0 && upazilaBounds.x + upazilaBounds.width <= 320);
  assert(upazilaBounds.y >= 0 && upazilaBounds.y + upazilaBounds.height <= 500);
  assert(upazilaBounds.height <= 280);
  assert(
    await upazilaMenu.evaluate(
      (menu) => menu.scrollHeight > menu.clientHeight,
    ),
    "Upazila menu should scroll internally",
  );
  await upazilaMenu.getByRole("option", { name: "Debidwar" }).click();
  assert.equal(await upazilaNative.inputValue(), "11");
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
  await page.setViewportSize({ width: 1440, height: 900 });
  await district.click();
  const desktopDistrictMenu = page.getByRole("listbox", { name: "District options" });
  await desktopDistrictMenu.waitFor({ state: "visible" });
  const desktopDistrictBounds = await desktopDistrictMenu.boundingBox();
  assert(desktopDistrictBounds);
  assert(desktopDistrictBounds.x >= 0);
  assert(desktopDistrictBounds.x + desktopDistrictBounds.width <= 1440);
  assert(desktopDistrictBounds.y >= 0);
  assert(desktopDistrictBounds.y + desktopDistrictBounds.height <= 900);
  assert(desktopDistrictBounds.height <= 280);
  await district.press("Escape");
  await upazila.click();
  const desktopUpazilaMenu = page.getByRole("listbox", { name: "Upazila options" });
  await desktopUpazilaMenu.waitFor({ state: "visible" });
  const desktopUpazilaBounds = await desktopUpazilaMenu.boundingBox();
  assert(desktopUpazilaBounds);
  assert(desktopUpazilaBounds.x >= 0);
  assert(desktopUpazilaBounds.x + desktopUpazilaBounds.width <= 1440);
  assert(desktopUpazilaBounds.y >= 0);
  assert(desktopUpazilaBounds.y + desktopUpazilaBounds.height <= 900);
  assert(desktopUpazilaBounds.height <= 280);
  assert.deepEqual(errors, []);
});
