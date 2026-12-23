/* global document */
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { chromium } from "playwright";

const masterData = {
  bloodGroups: ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((label, index) => ({
    code: `GROUP_${index + 1}`,
    label,
  })),
  districts: Array.from({ length: 64 }, (_, index) => ({
    code: String(index + 1),
    name: `District ${index + 1}`,
    nameBn: `District ${index + 1}`,
  })),
  upazilas: Array.from({ length: 495 }, (_, index) => ({
    code: String(index + 1),
    name: `Area ${index + 1}`,
    nameBn: `Area ${index + 1}`,
    districtId: String((index % 64) + 1),
  })),
  cityCorporations: Array.from({ length: 12 }, (_, index) => ({
    code: String(index + 1),
    name: `City ${index + 1}`,
    nameBn: `City ${index + 1}`,
    districtId: String((index % 64) + 1),
  })),
};

function masterDataHeaders(route) {
  return {
    "access-control-allow-origin": route.request().headers().origin ?? "*",
  };
}

// Run separately against the local Next server. Never submit to real providers.
test("registration validation, location reset, upload retry, duplicate prevention and success", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.name));
  let attempts = 0,
    uploads = 0;
  let releaseUpload;
  const uploadPaused = new Promise((resolve) => {
    releaseUpload = resolve;
  });
  let release;
  const delay = new Promise((resolve) => {
    release = resolve;
  });
  await page.route("**/api/master-data", (route) =>
    route.fulfill({
      headers: masterDataHeaders(route),
      json: masterData,
    }),
  );
  await page.route("**/api/uploads/avatar", (route) => {
    uploads++;
    return uploads === 1
      ? uploadPaused.then(() => route.fulfill({ status: 502, json: { error: "failed" } }))
      : route.fulfill({ status: 201, json: { url: "https://i.ibb.co/test/avatar.webp" } });
  });
  await page.route("**/api/auth/sign-up/email", async (route) => {
    attempts++;
    const body = route.request().postDataJSON();
    assert.equal(body.image, "https://i.ibb.co/test/avatar.webp");
    for (const key of ["role", "status", "confirm"]) assert(!Object.hasOwn(body, key));
    if (attempts === 1) {
      await delay;
      return route.fulfill({ status: 422, json: { message: "Duplicate" } });
    }
    return route.fulfill({ status: 201, json: { success: true } });
  });
  await page.goto("http://localhost:3000/register", { waitUntil: "domcontentloaded" });
  await page.getByRole("region", { name: "Notifications" }).waitFor({ state: "attached" });
  await page.locator('svg[data-visual="join"]').waitFor({ state: "visible" });
  assert(await page.getByText("One act of care can make a difference.").isVisible());
  await page.locator('select[name="districtId"]').waitFor();
  assert.equal(
    await page.locator('label[for="district-trigger"]').getAttribute("for"),
    "district-trigger",
  );
  await page.locator('label[for="district-trigger"]').click({ position: { x: 8, y: 8 } });
  await page.getByRole("listbox", { name: "District options" }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.id), "district-trigger");
  assert.equal(await page.getByRole("listbox").count(), 1);
  await page.keyboard.press("Escape");
  for (const width of [320, 360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    assert(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
      ),
    );
  }
  const field = (name) => page.locator(`[name="${name}"]`);
  const submit = page.locator("main form").locator('button[type="submit"]');
  const alert = page.locator("main [role=alert]");
  await submit.click();
  assert.equal((await page.locator("input:invalid").count()) > 0, true);
  assert(await field("upazilaId").isDisabled());
  await field("districtId").selectOption("1");
  await page.locator('label[for="upazila-trigger"]').click({ position: { x: 8, y: 8 } });
  await page.getByRole("listbox", { name: "Upazila options" }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.id), "upazila-trigger");
  assert.equal(await page.getByRole("listbox").count(), 1);
  await page.keyboard.press("Escape");
  await field("upazilaId").selectOption("1");
  await field("districtId").selectOption("2");
  assert.equal(await field("upazilaId").inputValue(), "");
  await field("upazilaId").selectOption({ index: 1 });
  await field("name").fill("Browser test");
  await field("email").fill("invalid");
  await submit.click();
  assert(await field("email").evaluate((e) => !e.validity.valid));
  await field("email").fill("test@example.invalid");
  await page.check('input[value="O+"]');
  const password = randomUUID();
  await field("password").fill(password);
  await field("confirm").fill(randomUUID());
  await page.getByRole("button", { name: "Show password", exact: true }).click();
  assert.equal(await field("password").getAttribute("type"), "text");
  await submit.click();
  await alert.filter({ hasText: "do not match" }).waitFor();
  assert.equal(attempts, 0);
  await field("confirm").fill(password);
  await page.setInputFiles("input[type=file]", {
    name: "pixel.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await page.getByAltText("Selected photo").waitFor();
  await submit.click();
  const uploadToast = page
    .locator('[data-toast-kind="loading"]')
    .filter({ hasText: "Uploading your photo" });
  await uploadToast.waitFor();
  assert.equal(await uploadToast.locator('[role="status"]').count(), 1);
  releaseUpload();
  const uploadErrorToast = page
    .locator('[data-toast-kind="error"]')
    .filter({ hasText: "Photo upload failed" });
  await uploadErrorToast.waitFor();
  assert.equal(attempts, 0);
  await uploadErrorToast.getByRole("button", { name: "Dismiss error notification" }).click();
  await uploadErrorToast.waitFor({ state: "detached" });
  const sent = page.waitForRequest("**/api/auth/sign-up/email");
  await submit.click();
  await sent;
  assert(await submit.isDisabled());
  await page.locator("main form").evaluate((form) => form.requestSubmit());
  release();
  await page
    .locator('[data-toast-kind="error"]')
    .filter({ hasText: "already uses" })
    .waitFor();
  assert.equal(attempts, 1);
  await field("email").fill("other@example.invalid");
  await submit.click();
  await page.getByText("Welcome to RiskLife!").waitFor();
  await page.locator('[data-toast-kind="success"]').filter({ hasText: "donor account is ready" }).waitFor();
  await page.waitForURL("http://localhost:3000/");
  const successToast = page.locator('[data-toast-kind="success"]');
  await successToast.waitFor();
  assert.equal(await page.locator('[role=region][aria-label=Notifications]').count(), 1);
  assert.equal(await successToast.locator('[role="status"]').count(), 1);
  await page.setViewportSize({ width: 320, height: 800 });
  const toastBounds = await successToast.boundingBox();
  assert(toastBounds);
  assert(toastBounds.x >= 0 && toastBounds.x + toastBounds.width <= 320);
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(
    await successToast.evaluate((element) => globalThis.getComputedStyle(element).animationName),
    "none",
  );
  assert.equal(uploads, 2);
  assert.equal(attempts, 2);
  assert.deepEqual(errors, []);
});

test("registration waits for master data, surfaces an error and retries from a fixture", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  let release;
  const wait = new Promise((resolve) => {
    release = resolve;
  });
  let requests = 0;
  await page.route("**/api/master-data", async (route) => {
    requests++;
    if (requests === 1) {
      await wait;
      return route.fulfill({
        status: 503,
        headers: masterDataHeaders(route),
        json: {},
      });
    }
    return route.fulfill({
      headers: masterDataHeaders(route),
      json: masterData,
    });
  });
  await page.goto("http://localhost:3000/register");
  const submit = page.locator("main form").locator('button[type="submit"]');
  await page.getByText(/Loading blood groups/).waitFor();
  assert(await submit.isDisabled());
  release();
  await page.getByText(/Couldn’t load blood groups/).waitFor();
  assert(await submit.isDisabled());
  await page.getByRole("button", { name: "Retry" }).click();
  await page.locator("select[name=districtId]").waitFor();
  assert.equal(await page.locator("select[name=districtId] option").count(), 65);
  assert.equal(await page.locator("input[name=bloodGroup]").count(), 8);
  assert(await submit.isEnabled());
  assert.equal(requests, 2);
});
