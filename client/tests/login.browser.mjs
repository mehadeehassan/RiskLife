import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";

test("guest redirect, login validation, service errors and safe return", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(7000);
  const origin = "http://localhost:3000";
  await page.goto(origin + "/dashboard?view=mine", { waitUntil: "networkidle" });
  await page.getByRole("region", { name: "Notifications" }).waitFor({ state: "attached" });
  const url = new globalThis.URL(page.url());
  assert.equal(url.pathname, "/login");
  assert.equal(url.searchParams.get("next"), "/dashboard?view=mine");
  for (const width of [320, 360, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    assert(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
      ),
    );
    const image = page.locator('img[src*="donate-blood-save-lives.png"]:visible').first();
    const presentation = await image.evaluate(async (element) => {
      await element.decode();
      const { width: imageWidth, height: imageHeight } = element.getBoundingClientRect();
      return {
        imageWidth,
        imageHeight,
        objectFit: globalThis.getComputedStyle(element).objectFit,
        loaded: element.naturalWidth > 0,
      };
    });
    assert(presentation.loaded, `login illustration did not load at ${width}px`);
    assert.equal(presentation.objectFit, "contain");
    assert(Math.abs(presentation.imageWidth - 1.5 * presentation.imageHeight) < 2);
  }
  const submit = page.getByRole("button", { name: "Log in", exact: true });
  const email = page.locator("[name=email]");
  const password = page.locator("[name=password]");
  let code = 401;
  let attempts = 0;
  await page.route("**/api/auth/sign-in/email", async (route) => {
    attempts++;
    if (!code) return route.abort();
    if (code === 200) return route.fulfill({ json: { user: { id: "fixture" } } });
    return route.fulfill({ status: code, json: { message: "private error" } });
  });
  await submit.click();
  assert(await email.evaluate((input) => input.validity.valueMissing));
  await email.fill("test@example.invalid");
  await submit.click();
  assert(await password.evaluate((input) => input.validity.valueMissing));
  assert.equal(attempts, 0);
  await password.fill(randomUUID());
  await page.getByRole("button", { name: "Show password" }).click();
  assert.equal(await password.getAttribute("type"), "text");
  for (const [status, message] of [
    [401, "Incorrect"],
    [403, "blocked"],
    [503, "connection"],
    [429, "Too many"],
    [0, "connection"],
  ]) {
    code = status;
    await submit.click();
    const errorToast = page
      .locator('[data-toast-kind="error"]')
      .filter({ hasText: message });
    await errorToast.waitFor();
    assert.equal(await page.locator('[data-toast-kind="error"]').count(), 1);
    assert(!(await page.content()).includes("private error"));
  }
  code = 200;
  await page.route("**/api/auth/token", (r) => r.fulfill({ json: { token: "test-only" } }));
  await page.route("**/api/auth/me", (r) =>
    r.fulfill({
      json: {
        id: "fixture",
        name: "Test",
        email: "test@example.invalid",
        role: "donor",
        status: "active",
      },
    }),
  );
  await submit.click();
  const success = page.locator('[data-toast-kind="success"]').filter({ hasText: "Signed in successfully" });
  await success.waitFor();
  await page.setViewportSize({ width: 320, height: 800 });
  const bounds = await success.boundingBox();
  assert(bounds);
  assert(bounds.x >= 0 && bounds.x + bounds.width <= 320);

  await page.goto(origin + "/login?reason=logout");
  const loggedOut = page
    .locator('[data-toast-kind="success"]')
    .filter({ hasText: "logged out successfully" });
  await loggedOut.waitFor();
  assert.equal(await loggedOut.locator('[role="status"]').count(), 1);
  await page.goto(origin + "/login?reason=expired");
  const expired = page
    .locator('[data-toast-kind="info"]')
    .filter({ hasText: "session ended" });
  await expired.waitFor();
  assert.equal(await expired.locator('[role="status"]').count(), 1);
});
