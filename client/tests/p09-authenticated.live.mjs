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
  const sessions = new Map();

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
      sessions.set(roleEmail, await page.context().cookies(origin));
      return;
    }
  }

  async function applySession(roleEmail) {
    const cookies = sessions.get(roleEmail);
    assert(cookies?.length);
    await page.context().clearCookies();
    await page.context().addCookies(cookies);
  }

  async function bearer(roleEmail) {
    await applySession(roleEmail);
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

  await applySession(emails.owner);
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
  await page.waitForURL(origin + "/dashboard/my-donation-requests", { timeout: 20000 });
  await page.getByText("P09 Browser Recipient").waitFor();
  await responsive();

  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await page.getByText("Edit donation request").waitFor();
  await page.locator('input[name="recipientName"]').fill("P09 Browser Recipient Updated");
  await page.getByRole("button", { name: "Save changes" }).click();
  try {
    await page.waitForURL(origin + "/dashboard/my-donation-requests", { timeout: 20000 });
  } catch {
    const errors = await page.locator('[role="alert"]').allTextContents();
    throw new Error(`Request edit did not complete at ${new URL(page.url()).pathname}: ${errors.join(" ")}`);
  }
  await page.getByText("P09 Browser Recipient Updated").waitFor();

  await page.getByRole("link", { name: "Edit", exact: true }).click();
  const pendingRequest = await db.collection("donationRequests").findOne({
    requesterEmail: emails.owner,
    recipientName: "P09 Browser Recipient Updated",
  });
  assert(pendingRequest);
  const cancelResponsePromise = page.waitForResponse(
    (response) =>
      response.url().endsWith("/donation-requests/" + pendingRequest._id.toHexString() + "/status") &&
      response.request().method() === "PATCH",
  );
  const ownerDialog = new Promise((resolve, reject) => {
    page.once("dialog", (dialog) => {
      const message = dialog.message();
      void dialog.accept().then(() => resolve(message), reject);
    });
  });
  await page.getByRole("button", { name: "Cancel request" }).click();
  assert.match(await ownerDialog, /cancel.*remain in your request history/i);
  const cancelResponse = await cancelResponsePromise;
  assert.equal(cancelResponse.status(), 200, await cancelResponse.text());
  await page.waitForURL(origin + "/dashboard/my-donation-requests", { timeout: 20000 });
  assert.equal(await page.getByRole("link", { name: "Edit", exact: true }).count(), 0);
  assert.equal(await page.getByRole("link", { name: "View", exact: true }).count(), 0);
  const canceledRequest = await db.collection("donationRequests").findOne({
    requesterEmail: emails.owner,
    recipientName: "P09 Browser Recipient Updated",
  });
  assert(canceledRequest);
  assert.equal(canceledRequest.status, "canceled");
  assert.equal(canceledRequest.address, "P09 Browser private address");
  assert.equal(canceledRequest.statusHistory.at(-1).fromStatus, "pending");
  assert.equal(canceledRequest.statusHistory.at(-1).toStatus, "canceled");

  const cancelFilter = page.getByLabel("Status");
  const canceledHistoryResponsePromise = page.waitForResponse(
    (response) =>
      response.url().includes("/donation-requests/my?") &&
      new URL(response.url()).searchParams.get("status") === "canceled",
    { timeout: 20000 },
  );
  await cancelFilter.selectOption("canceled");
  const canceledHistoryResponse = await canceledHistoryResponsePromise;
  assert.equal(canceledHistoryResponse.status(), 200, await canceledHistoryResponse.text());
  await page.getByText("P09 Browser Recipient Updated").waitFor({ timeout: 20000 });
  await page.getByText("Canceled", { exact: true }).waitFor({ timeout: 20000 });
  const publicRequests = await page.request.get(api + "/donation-requests");
  assert.equal(publicRequests.status(), 200);
  assert(!(await publicRequests.json()).items.some((item) => item.id === canceledRequest._id.toHexString()));
  const featuredRequests = await page.request.get(api + "/donation-requests/featured");
  assert.equal(featuredRequests.status(), 200);
  assert(!(await featuredRequests.json()).items.some((item) => item.id === canceledRequest._id.toHexString()));

  const ownerTokenResponse = await page.request.get(origin + "/api/auth/token");
  assert.equal(ownerTokenResponse.status(), 200);
  const ownerToken = (await ownerTokenResponse.json()).token;
  const canceledDelete = await page.request.delete(
    api + "/donation-requests/" + canceledRequest._id.toHexString(),
    { headers: { authorization: "Bearer " + ownerToken, "if-match": String(canceledRequest.version) } },
  );
  assert.equal(canceledDelete.status(), 404);

  const pendingForAdminResponse = await page.request.post(api + "/donation-requests", {
    headers: {
      authorization: "Bearer " + ownerToken,
      "content-type": "application/json",
    },
    data: {
      recipientName: "P09 Admin Cancellation",
      districtId: "1",
      upazilaId: "1",
      hospital: "P09 Browser Hospital",
      address: "P09 private admin address",
      bloodGroup: "A+",
      donationDate: "2030-01-01",
      donationTime: "12:00",
      message: "P09 private admin message",
    },
  });
  assert.equal(pendingForAdminResponse.status(), 201);
  const adminPending = await db.collection("donationRequests").findOne({
    requesterEmail: emails.owner,
    recipientName: "P09 Admin Cancellation",
  });
  assert(adminPending);
  await applySession(emails.admin);
  await page.goto(origin + "/dashboard/all-blood-donation-request", { waitUntil: "networkidle" });
  const adminPendingCard = page.getByText("P09 Admin Cancellation", { exact: true }).locator("xpath=../..");
  const adminDialog = new Promise((resolve, reject) => {
    page.once("dialog", (dialog) => {
      const message = dialog.message();
      void dialog.accept().then(() => resolve(message), reject);
    });
  });
  await adminPendingCard.getByRole("button", { name: "Cancel request" }).click();
  assert.match(await adminDialog, /remain in the database/i);
  await page.getByText("Request canceled.", { exact: true }).waitFor();
  assert.equal((await db.collection("donationRequests").findOne({ _id: adminPending._id })).status, "canceled");

  const pendingForVolunteerResponse = await page.request.post(api + "/donation-requests", {
    headers: {
      authorization: "Bearer " + ownerToken,
      "content-type": "application/json",
    },
    data: {
      recipientName: "P09 Volunteer Resolution",
      districtId: "1",
      upazilaId: "1",
      hospital: "P09 Browser Hospital",
      address: "P09 private address",
      bloodGroup: "A+",
      donationDate: "2030-01-01",
      donationTime: "12:00",
      message: "P09 private message",
    },
  });
  assert.equal(pendingForVolunteerResponse.status(), 201);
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

  await applySession(emails.volunteer);
  await page.goto(origin + "/dashboard/all-blood-donation-request", { waitUntil: "networkidle" });
  await responsive();
  assert.equal(await page.getByRole("link", { name: "Create request" }).count(), 0);
  assert.equal(await page.getByRole("link", { name: "Edit", exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Delete request" }).count(), 0);
  const volunteerDialog = new Promise((resolve, reject) => {
    page.once("dialog", (dialog) => {
      const message = dialog.message();
      void dialog.accept().then(() => resolve(message), reject);
    });
  });
  await page.getByRole("button", { name: "Cancel request", exact: true }).click();
  assert.match(await volunteerDialog, /remain in the database/i);

  await page.goto(origin + "/dashboard/create-donation-request", { waitUntil: "networkidle" });
  assert.equal(new URL(page.url()).pathname, "/dashboard");

  await applySession(emails.admin);
  await page.goto(origin + "/dashboard/all-blood-donation-request", { waitUntil: "networkidle" });
  await page.getByText("All donation requests").waitFor();
  await responsive();
  await page.goto(origin + "/dashboard/create-donation-request", { waitUntil: "networkidle" });
  assert.equal(new URL(page.url()).pathname, "/dashboard");

});
