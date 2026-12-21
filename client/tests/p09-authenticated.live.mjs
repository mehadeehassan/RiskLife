import assert from "node:assert/strict";
/* global document, innerWidth, URL, setTimeout */
import { randomUUID } from "node:crypto";
import test from "node:test";
import { chromium } from "playwright";
import { createDatabase } from "../../server/src/db/database.ts";
import { readEnv } from "../../server/src/config/env.ts";

test("P09 authenticated browser donor, admin and volunteer workflows", async (t) => {
  const origin = "http://localhost:3000";
  const api = "http://localhost:4000/api";
  const pool = createDatabase(readEnv());
  const db = await pool.connect();
  const users = db.collection("user");
  const password = randomUUID();
  const suffix = randomUUID();
  const emails = {
    owner: "p09-browser-owner-" + suffix + "@example.invalid",
    donor: "p09-browser-donor-" + suffix + "@example.invalid",
    admin: "p09-browser-admin-" + suffix + "@example.invalid",
    volunteer: "p09-browser-volunteer-" + suffix + "@example.invalid",
  };
  t.after(async () => {
    try {
      await db.collection("donationRequests").deleteMany({
        requesterEmail: { $in: Object.values(emails) },
      });
      for (const email of Object.values(emails)) {
        const fixture = await users.findOne({ email });
        if (fixture) {
          await db.collection("session").deleteMany({ userId: fixture._id });
          await db.collection("account").deleteMany({ userId: fixture._id });
          await users.deleteOne({ _id: fixture._id, email });
        }
      }
    } finally {
      await pool.close();
    }
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(20000);
  const widths = [320, 360, 390, 768, 1024, 1440];

  async function signup(roleEmail, name) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await page.request.post(origin + "/api/auth/sign-up/email", {
        headers: { origin },
        data: {
          name,
          email: roleEmail,
          password,
          districtId: "1",
          upazilaId: "1",
          bloodGroup: "A+",
        },
      });
      if (response.status() === 429 && attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 61000));
        continue;
      }
      assert.equal(response.status(), 201);
      return;
    }
  }

  async function signin(roleEmail) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await page.request.post(origin + "/api/auth/sign-in/email", {
        headers: { origin },
        data: { email: roleEmail, password, rememberMe: true },
      });
      if (response.status() === 429 && attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 61000));
        continue;
      }
      assert.equal(response.status(), 200);
      return;
    }
  }

  async function bearer(roleEmail) {
    await signin(roleEmail);
    const response = await page.request.get(origin + "/api/auth/token");
    assert.equal(response.status(), 200);
    return (await response.json()).token;
  }

  async function responsive() {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 850 });
      assert(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        String(width),
      );
    }
  }

  await signup(emails.owner, "P09 Browser Owner");
  await signup(emails.donor, "P09 Browser Donor");
  await signup(emails.admin, "P09 Browser Admin");
  await signup(emails.volunteer, "P09 Browser Volunteer");

  for (const [email, role] of [
    [emails.admin, "admin"],
    [emails.volunteer, "volunteer"],
  ]) {
    const fixture = await users.findOne({ email });
    assert(fixture);
    await users.updateOne({ _id: fixture._id, email }, { $set: { role } });
  }

  await signin(emails.owner);
  await page.goto(origin + "/dashboard/create-donation-request", { waitUntil: "networkidle" });
  await page.locator('input[name="recipientName"]').fill("P09 Browser Recipient");
  await page.locator('input[name="bloodGroup"][value="A+"]').check({ force: true });
  await page.locator('select[name="districtId"]').count();
  await page.locator('select[name="districtId"]').selectOption("1");
  await page.locator('select[name="upazilaId"]').selectOption("1");
  await page.locator('input[name="hospital"]').fill("P09 Browser Hospital");
  await page.locator('textarea[name="address"]').fill("P09 Browser private address");
  await page.locator('input[name="donationDate"]').fill("2030-01-01");
  await page.locator('input[name="donationTime"]').fill("12:00");
  await page.locator('textarea[name="message"]').fill("P09 Browser private message");
  await page.getByRole("button", { name: "Create request" }).click();
  await page.waitForURL(origin + "/dashboard/my-donation-requests");
  await page.getByText("P09 Browser Recipient").waitFor();
  await responsive();

  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await page.getByText("Edit donation request").waitFor();
  await page.locator('input[name="recipientName"]').fill("P09 Browser Recipient Updated");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.waitForURL(origin + "/dashboard/my-donation-requests");
  await page.getByText("P09 Browser Recipient Updated").waitFor();

  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete request" }).click();
  await page.waitForURL(origin + "/dashboard/my-donation-requests");

  await signin(emails.owner);
  await page.goto(origin + "/dashboard/create-donation-request", { waitUntil: "networkidle" });
  await page.locator('input[name="recipientName"]').fill("P09 Volunteer Resolution");
  await page.locator('input[name="bloodGroup"][value="A+"]').check({ force: true });
  await page.locator('select[name="districtId"]').selectOption("1");
  await page.locator('select[name="upazilaId"]').selectOption("1");
  await page.locator('input[name="hospital"]').fill("P09 Browser Hospital");
  await page.locator('textarea[name="address"]').fill("P09 private address");
  await page.locator('input[name="donationDate"]').fill("2030-01-01");
  await page.locator('input[name="donationTime"]').fill("12:00");
  await page.locator('textarea[name="message"]').fill("P09 private message");
  await page.getByRole("button", { name: "Create request" }).click();
  await page.waitForURL(origin + "/dashboard/my-donation-requests");

  const request = await db.collection("donationRequests").findOne({
    requesterEmail: emails.owner,
    recipientName: "P09 Volunteer Resolution",
  });
  assert(request);

  const donorToken = await bearer(emails.donor);
  const claim = await page.request.post(api + "/donation-requests/" + request._id.toHexString() + "/confirm", {
    headers: { authorization: "Bearer " + donorToken, "content-type": "application/json", "if-match": "1" },
    data: {},
  });
  assert.equal(claim.status(), 200);

  await signin(emails.volunteer);
  await page.goto(origin + "/dashboard/all-blood-donation-request", { waitUntil: "networkidle" });
  await responsive();
  assert.equal(await page.getByRole("link", { name: "Create request" }).count(), 0);
  assert.equal(await page.getByRole("link", { name: "Edit", exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Delete request" }).count(), 0);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  await signin(emails.admin);
  await page.goto(origin + "/dashboard/all-blood-donation-request", { waitUntil: "networkidle" });
  await page.getByText("All donation requests").waitFor();
  await responsive();
  await page.goto(origin + "/dashboard/create-donation-request", { waitUntil: "networkidle" });
  assert.equal(new URL(page.url()).pathname, "/dashboard");

  await signin(emails.volunteer);
  await page.goto(origin + "/dashboard/create-donation-request", { waitUntil: "networkidle" });
  assert.equal(new URL(page.url()).pathname, "/dashboard");
});
