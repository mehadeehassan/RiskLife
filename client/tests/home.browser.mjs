import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";

test("guest home, responsive navigation, public feed and retry", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.name));
  let release;
  const ready = new Promise((resolve) => {
    release = resolve;
  });
  let mode = "empty";
  await page.route("**/donation-requests/featured", async (route) => {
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
            districtId: "1",
            upazilaId: "1",
            bloodGroup: "B+",
            neededAt: "2030-05-15T06:00:00Z",
            hospital: "Test hospital",
            description: "Example public note",
          },
        ],
      },
    });
  });
  await page.goto("http://localhost:3000/");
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
  for (const width of [320, 360, 390, 768, 1024, 1440]) {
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
    for (const href of ["/login", "/register"])
      assert(await page.locator('header a[href="' + href + '"]').isVisible());
    assert.equal(await page.locator('header a[href="/dashboard"]').count(), 0);
    await page.locator('header a[href="#requests"]').click();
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
  assert.match(await page.locator("time").innerText(), /12:00/);
  assert.deepEqual(errors, []);
});
