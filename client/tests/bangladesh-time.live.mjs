/* global URL, setTimeout */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { chromium } from "playwright";
import { createDatabase } from "../../server/src/db/database.ts";
import { readEnv } from "../../server/src/config/env.ts";

test(
  "Bangladesh schedule creation, persistence, display, and edit are timezone-independent",
  { timeout: 5 * 60 * 1000 },
  async (t) => {
    const origin = "http://localhost:3000";
    const suffix = randomUUID();
    const email = `timezone-${suffix}@example.invalid`;
    const password = randomUUID();
    const fixtures = [
      { zone: "Asia/Dhaka", time: "22:00", utc: "2030-01-01T16:00:00.000Z", label: "1 Jan 2030, 10:00 PM Bangladesh time" },
      { zone: "Asia/Dhaka", time: "00:00", utc: "2029-12-31T18:00:00.000Z", label: "1 Jan 2030, 12:00 AM Bangladesh time" },
      { zone: "UTC", time: "12:00", utc: "2030-01-01T06:00:00.000Z", label: "1 Jan 2030, 12:00 PM Bangladesh time" },
      { zone: "America/New_York", time: "09:30", utc: "2030-01-01T03:30:00.000Z", label: "1 Jan 2030, 9:30 AM Bangladesh time" },
    ];
    const pool = createDatabase(readEnv());
    let db;
    let browser;
    let user;

    t.after(async () => {
      try {
        if (db) {
          const fixture =
            user ??
            (await db.collection("user").findOne(
              { email },
              { projection: { _id: 1, email: 1 } },
            ));
          if (!fixture) return;
          await db.collection("donationRequests").deleteMany({
            requesterId: fixture._id,
            requesterEmail: email,
          });
          await db.collection("session").deleteMany({ userId: fixture._id });
          await db.collection("account").deleteMany({ userId: fixture._id });
          await db.collection("verification").deleteMany({ identifier: email });
          await db.collection("user").deleteOne({ _id: fixture._id, email });
          assert.equal(await db.collection("user").countDocuments({ _id: fixture._id, email }), 0);
          assert.equal(await db.collection("session").countDocuments({ userId: fixture._id }), 0);
          assert.equal(await db.collection("account").countDocuments({ userId: fixture._id }), 0);
          assert.equal(
            await db.collection("donationRequests").countDocuments({
              requesterId: fixture._id,
              requesterEmail: email,
            }),
            0,
          );
        }
      } finally {
        await browser?.close();
        await pool.close();
      }
    });

    db = await pool.connect();
    browser = await chromium.launch();
    const signupContext = await browser.newContext();
    const signupPage = await signupContext.newPage();
    const signup = await signupPage.request.post(origin + "/api/auth/sign-up/email", {
      headers: { origin },
      data: {
        name: "Timezone Test Donor",
        email,
        password,
        districtId: "1",
        upazilaId: "1",
        bloodGroup: "A+",
      },
    });
    assert.equal(signup.status(), 201, "Create the exact disposable donor account");
    const cookies = await signupContext.cookies(origin);
    assert(cookies.length, "Signup must establish a browser session");
    await signupContext.close();
    user = await db.collection("user").findOne({ email }, { projection: { _id: 1, email: 1 } });
    assert(user);

    const acceptanceSchedules = [
      { time: "22:00", utc: "2026-12-25T16:00:00.000Z" },
      { time: "00:00", utc: "2026-12-24T18:00:00.000Z" },
      { time: "12:00", utc: "2026-12-25T06:00:00.000Z" },
      { time: "09:30", utc: "2026-12-25T03:30:00.000Z" },
    ];
    for (const zone of ["Asia/Dhaka", "UTC", "America/New_York"]) {
      const context = await browser.newContext({
        timezoneId: zone,
        viewport: { width: 1280, height: 900 },
      });
      await context.addCookies(cookies);
      const page = await context.newPage();
      const submitted = [];
      await page.clock.setFixedTime(new Date("2026-12-01T00:00:00.000Z"));
      await page.route(
        (url) => new URL(url).pathname === "/api/auth/token",
        async (route) =>
          route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ token: "timezone-browser-test" }),
          }),
      );
      await page.route(
        (url) => new URL(url).pathname === "/api/donation-requests",
        async (route) => {
          if (route.request().method() !== "POST") return route.continue();
          submitted.push(route.request().postDataJSON());
          await route.fulfill({
            status: 201,
            contentType: "application/json",
            headers: { "Access-Control-Allow-Origin": origin },
            body: "{}",
          });
        },
      );
      try {
        for (const [index, schedule] of acceptanceSchedules.entries()) {
          await page.goto(origin + "/dashboard/create-donation-request", {
            waitUntil: "domcontentloaded",
          });
          await page.locator('input[name="recipientName"]').waitFor();
          await page.locator('input[name="recipientName"]').fill(`2026 timezone ${zone} ${index}`);
          await page.locator('input[name="bloodGroup"][value="A+"]').check({ force: true });
          await page.locator('select[name="districtId"]').selectOption("1");
          await page.locator('select[name="locationType"]').selectOption("upazila");
          await page.locator('select[name="upazilaId"]').selectOption("1");
          await page.locator('input[name="hospital"]').fill("Timezone Acceptance Hospital");
          await page.locator('input[name="contactNumber"]').fill("01712345678");
          await page.locator('textarea[name="address"]').fill("Timezone acceptance address");
          await page.locator('input[name="donationDate"]').fill("2026-12-25");
          await page.locator('input[name="donationTime"]').fill(schedule.time);
          await page.locator('textarea[name="message"]').fill("Timezone acceptance schedule");
          await Promise.all([
            page.waitForURL(origin + "/dashboard/my-donation-requests"),
            page.getByRole("button", { name: "Create request" }).click(),
          ]);
          assert.equal(submitted[index]?.donationDate, "2026-12-25");
          assert.equal(submitted[index]?.donationTime, schedule.time);
          assert.equal(submitted[index]?.neededAt, schedule.utc, `${zone} ${schedule.time}`);
        }
      } finally {
        await context.close();
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 11000));

    for (let index = 0; index < fixtures.length; index++) {
      const fixture = fixtures[index];
      const context = await browser.newContext({
        timezoneId: fixture.zone,
        viewport: { width: 1280, height: 900 },
      });
      await context.addCookies(cookies);
      const page = await context.newPage();
      const createRequests = [];
      const tokenStatuses = [];
      page.on("request", (request) => {
        if (
          new URL(request.url()).pathname === "/api/donation-requests" &&
          request.method() === "POST"
        )
          createRequests.push(request);
      });
      page.on("response", (response) => {
        if (new URL(response.url()).pathname === "/api/auth/token")
          tokenStatuses.push(response.status());
      });
      page.setDefaultTimeout(15000);
      try {
        await page.goto(origin + "/dashboard/create-donation-request", {
          waitUntil: "domcontentloaded",
        });
        await page.locator('input[name="recipientName"]').waitFor();
        const recipientName = `Timezone request ${index + 1} ${suffix.slice(0, 8)}`;
        await page.locator('input[name="recipientName"]').fill(recipientName);
        await page.locator('input[name="bloodGroup"][value="A+"]').check({ force: true });
        await page.locator('select[name="districtId"]').selectOption("1");
        await page.locator('select[name="locationType"]').selectOption("upazila");
        await page.locator('select[name="upazilaId"]').selectOption("1");
        await page.locator('input[name="hospital"]').fill("Timezone Test Hospital");
        await page.locator('input[name="contactNumber"]').fill("01712345678");
        await page.locator('textarea[name="address"]').fill("Disposable timezone test address");
        await page.locator('input[name="donationDate"]').fill("2030-01-01");
        await page.locator('input[name="donationTime"]').fill(fixture.time);
        await page.locator('textarea[name="message"]').fill("Disposable timezone test message");
        if (index === 0) {
          const dateField = page.locator('input[name="donationDate"]');
          await dateField.fill("");
          assert.equal(await dateField.evaluate((element) => element.validity.valueMissing), true);
          await dateField.fill("2000-01-01");
          await page.getByRole("button", { name: "Create request" }).click();
          await page
            .getByRole("alert")
            .filter({ hasText: "Choose a future donation time in Bangladesh time." })
            .waitFor();
          assert.equal(createRequests.length, 0);
          assert.equal(
            await db.collection("donationRequests").countDocuments({ requesterId: user._id }),
            0,
          );
          await dateField.fill("2030-01-01");
        }
        const createResponsePromise = page.waitForResponse((response) =>
          new URL(response.url()).pathname === "/api/donation-requests" &&
          response.request().method() === "POST",
        );
        await page.getByRole("button", { name: "Create request" }).click();
        const createResponse = await createResponsePromise;
        assert.equal(createResponse.status(), 201, `${fixture.zone} ${fixture.time} create`);
        assert.equal(
          createResponse.request().postDataJSON().neededAt,
          fixture.utc,
          `${fixture.zone} ${fixture.time} API UTC payload`,
        );
        try {
          await page.getByText(recipientName, { exact: true }).waitFor();
        } catch (error) {
          const alerts = await page.locator('[role="alert"]').allTextContents();
          throw new Error(
            `${fixture.zone} ${fixture.time} request was not visible; ` +
              `alerts=${alerts.join(" | ") || "<none>"}; tokenStatuses=${tokenStatuses.join(",") || "<none>"}`,
            { cause: error },
          );
        }

        const row = await db.collection("donationRequests").findOne({
          requesterId: user._id,
          requesterEmail: email,
          recipientName,
        });
        assert(row, "Persisted request exists for the exact disposable donor");
        assert(row.neededAt instanceof Date);
        assert.equal(row.neededAt.toISOString(), fixture.utc);
        assert.equal(row.donationDate, "2030-01-01");
        assert.equal(row.donationTime, fixture.time);

        if (index === 0) {
          await page.getByRole("link", { name: "Edit", exact: true }).click();
          await page.getByText("Current donation schedule", { exact: true }).waitFor();
          await page.getByText(fixture.label, { exact: true }).waitFor();
          await page.locator('input[name="recipientName"]').fill(recipientName + " Updated");
          const editResponsePromise = page.waitForResponse((response) =>
            new URL(response.url()).pathname.endsWith(`/donation-requests/${row._id.toHexString()}`) &&
            response.request().method() === "PATCH",
          );
          await page.getByRole("button", { name: "Save changes" }).click();
          const editResponse = await editResponsePromise;
          assert.equal(editResponse.status(), 200);
          await page.getByText(recipientName + " Updated", { exact: true }).waitFor();
          const editedRow = await db.collection("donationRequests").findOne({
            _id: row._id,
            requesterId: user._id,
          });
          assert(editedRow);
          assert.equal(editedRow.neededAt.toISOString(), fixture.utc);
          assert.equal(editedRow.donationDate, "2030-01-01");
          assert.equal(editedRow.donationTime, fixture.time);
        }

        await page.goto(origin + "/donation-requests/" + row._id.toHexString(), {
          waitUntil: "domcontentloaded",
        });
        await page.getByText(fixture.label, { exact: true }).waitFor();
      } finally {
        await context.close();
      }
    }
  },
);
