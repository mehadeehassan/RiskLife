import assert from "node:assert/strict";
/* global document, getComputedStyle, innerWidth, process, setTimeout, URL */
import { randomUUID } from "node:crypto";
import test from "node:test";
import { chromium } from "playwright";
import { createDatabase } from "../../server/src/db/database.ts";
import { readEnv } from "../../server/src/config/env.ts";

test(
  "P09 to P11 authenticated browser donor, admin and volunteer workflows",
  { timeout: 9 * 60 * 1000 },
  async () => {
    const origin = "http://localhost:3000";
    const api = "http://localhost:4000/api";
    const timeout = 20_000;
    const suffix = randomUUID();
    const emails = {
      unrelated: `p10-unrelated-${suffix}@example.invalid`,
      owner: `p09-browser-owner-${suffix}@example.invalid`,
      donor: `p09-browser-donor-${suffix}@example.invalid`,
      admin: `p09-browser-admin-${suffix}@example.invalid`,
      volunteer: `p09-browser-volunteer-${suffix}@example.invalid`,
    };
    const emailList = Object.values(emails);
    const password = randomUUID();
    const pool = createDatabase(readEnv());
    let db;
    let users;
    let browser;
    let page;
    let stage = "connecting to the test database";
    const pageErrors = [];
    const tokenResponses = [];
    const sessions = new Map();
    const testNames = {
      owner: `P09 ${suffix.slice(0, 8)} Owner Cancellation`,
      admin: `P09 ${suffix.slice(0, 8)} Admin Cancellation`,
      volunteerPending: `P09 ${suffix.slice(0, 8)} Volunteer Pending`,
      volunteerInProgress: `P09 ${suffix.slice(0, 8)} Volunteer In Progress`,
    };
    const hospitals = {
      owner: `P09-${suffix.slice(0, 12)} Owner Hospital`,
      admin: `P09-${suffix.slice(0, 12)} Admin Hospital`,
      volunteerPending: `P09-${suffix.slice(0, 12)} Pending Hospital`,
      volunteerInProgress: `P09-${suffix.slice(0, 12)} InProgress Hospital`,
    };
    const baseRequest = (recipientName, hospital) => ({
      recipientName,
      districtId: "1",
      upazilaId: "1",
      hospital,
      address: "Disposable private address",
      bloodGroup: "A+",
      donationDate: "2030-01-01",
      donationTime: "12:00",
      message: "Disposable private message",
      contactNumber: "01712345678",
    });

    function mark(nextStage) {
      stage = nextStage;
      process.stderr.write(`[P09 browser] ${stage}\n`);
    }

    async function visible(locator, label) {
      try {
        await locator.waitFor({ state: "visible", timeout });
      } catch (error) {
        const alerts = page ? await page.locator('[role="alert"]').allTextContents().catch(() => []) : [];
        throw new Error(
          `${label} was not visible at ${page?.url() ?? "<no page>"}; alerts: ${alerts.join(" | ") || "<none>"}`,
          { cause: error },
        );
      }
    }

    async function checkLayout() {
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        "Dashboard overflow");
    }

    async function checkResponsiveLayout() {
      const previous = page.viewportSize() ?? { width: 1280, height: 900 };
      for (const width of [320, 375, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await checkLayout();
      }
      await page.setViewportSize(previous);
    }

    async function checkRequestAnimation() {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const glow = page.locator("[data-request-ambient-glow]").first();
      await visible(glow, "Request background glow");
      assert.notEqual(
        await glow.evaluate((element) => getComputedStyle(element).animationName),
        "none",
      );
      await page.emulateMedia({ reducedMotion: "reduce" });
      assert.equal(
        await glow.evaluate((element) => getComputedStyle(element).animationName),
        "none",
      );
      await page.emulateMedia({ reducedMotion: "no-preference" });
    }

    async function captureManagementScreenshots(role) {
      for (const width of [320, 375, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: width <= 375 ? 812 : 1000 });
        await checkLayout();
        const filters = page.getByRole("group", { name: "Filter requests by status" });
        const bounds = await filters.evaluate((group) => {
          const container = group.getBoundingClientRect();
          return {
            clientWidth: group.clientWidth,
            scrollWidth: group.scrollWidth,
            buttonsOutside: Array.from(group.querySelectorAll("button")).filter((button) => {
              const buttonBounds = button.getBoundingClientRect();
              return buttonBounds.left < container.left - 1 || buttonBounds.right > container.right + 1;
            }).length,
          };
        });
        assert(
          bounds.scrollWidth <= bounds.clientWidth + 1 && bounds.buttonsOutside === 0,
          `Status filters overflow at ${width}px: ${JSON.stringify(bounds)}`,
        );
      }
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.screenshot({
        path: `/tmp/risklife-${role}-request-management-desktop.png`,
        fullPage: true,
      });
      await page.setViewportSize({ width: 375, height: 812 });
      await page.screenshot({
        path: `/tmp/risklife-${role}-request-management-mobile.png`,
        fullPage: true,
      });
      await page.setViewportSize({ width: 1440, height: 1000 });
    }

    async function checkTotals(created, assigned) {
      await navigate("/dashboard");
      if (new URL(page.url()).searchParams.get("reason") === "unavailable") {
        const probe = await page.request.get(origin + "/api/auth/token", { timeout });
        const body = await probe.json().catch(() => ({}));
        mark(
          `retrying dashboard identity after token endpoint HTTP ${probe.status()} ` +
            `(retry-after=${probe.headers()["retry-after"] ?? "none"}, token=${typeof body.token === "string"})`,
        );
        await new Promise((resolve) => setTimeout(resolve, 11000));
        await navigate("/dashboard");
      }
      for (const [name, value] of [["Requests created by me", created], ["Donations assigned to me", assigned]]) {
        const card = page.getByRole("region", { name, exact: true });
        await visible(card, name);
        assert.equal(await card.locator("strong").innerText(), String(value));
      }
      await checkLayout();
    }

    async function navigate(path) {
      mark(`navigating to ${path}`);
      await page.goto(origin + path, { waitUntil: "domcontentloaded", timeout });
      if (
        path.startsWith("/dashboard") &&
        new URL(page.url()).searchParams.get("reason") === "unavailable"
      ) {
        const probe = await page.request.get(origin + "/api/auth/token", { timeout });
        if (probe.status() === 429) {
          mark("retrying protected navigation after token endpoint HTTP 429");
          await page.waitForTimeout(11000);
          await page.goto(origin + path, { waitUntil: "domcontentloaded", timeout });
        }
      }
    }

    async function waitForUrl(path) {
      mark(`waiting for ${path}`);
      await page.waitForURL((url) => url.pathname === path, { timeout });
    }

    async function waitForResponse(predicate, label) {
      try {
        return await page.waitForResponse(predicate, { timeout });
      } catch (error) {
        throw new Error(`${label} response did not arrive at ${page.url()}`, { cause: error });
      }
    }

    async function expectStatus(response, expected, label) {
      const actual = response.status();
      const details = actual === expected ? "" : `; response: ${await response.text()}`;
      assert.equal(actual, expected, `${label}${details}`);
    }

    async function apiRequest(method, path, token, data, headers = {}) {
      const options = {
        timeout,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
      };
      if (data !== undefined) options.data = data;
      return page.request[method.toLowerCase()](api + path, options);
    }

    async function signup(email, name) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await page.request.post(origin + "/api/auth/sign-up/email", {
          timeout,
          headers: { origin },
          data: {
            name,
            email,
            password,
            districtId: "1",
            upazilaId: "1",
            bloodGroup: "A+",
          },
        });
        if (response.status() === 429 && attempt === 0) {
          const retryAfterHeader = response.headers()["retry-after"];
          const retryAfter = retryAfterHeader === undefined ? 60 : Number(retryAfterHeader);
          assert(Number.isFinite(retryAfter) && retryAfter > 0 && retryAfter <= 120);
          await new Promise((resolve) => setTimeout(resolve, (retryAfter + 0.25) * 1000));
          continue;
        }
        await expectStatus(response, 201, `Signup for disposable ${name}`);
        sessions.set(email, await page.context().cookies(origin));
        return;
      }
      throw new Error(`Signup for disposable ${name} did not complete after the advertised rate-limit window.`);
    }

    async function applySession(email) {
      // Stop the previous page’s session refresh before switching test identities.
      await page.goto("about:blank", { timeout });
      const cookies = sessions.get(email);
      assert(cookies?.length, `Missing disposable session for ${email}`);
      await page.context().clearCookies();
      await page.context().addCookies(cookies);
    }

    async function bearer(email) {
      await applySession(email);
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await page.request.get(origin + "/api/auth/token", { timeout });
        if (response.status() === 429 && attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 11000));
          continue;
        }
        await expectStatus(response, 200, "JWT issuance for a disposable browser actor");
        return (await response.json()).token;
      }
      throw new Error("JWT issuance did not recover after the observed auth-token rate-limit window.");
    }

    async function confirmAndWait(button, pattern, label, predicate, responseLabel) {
      const dialogPromise = page.waitForEvent("dialog", { timeout }).then(async (dialog) => {
        const message = dialog.message();
        process.stderr.write(`[P09 browser] ${label}: dialog opened\n`);
        await dialog.accept();
        process.stderr.write(`[P09 browser] ${label}: dialog accepted\n`);
        assert.match(message, pattern, label);
      });
      const responsePromise = waitForResponse(predicate, responseLabel).then((response) => {
        process.stderr.write(`[P09 browser] ${responseLabel}: HTTP ${response.status()}\n`);
        return response;
      });
      process.stderr.write(`[P09 browser] ${label}: clicking button\n`);
      const actionPromise = button.click({ timeout }).then(() => {
        process.stderr.write(`[P09 browser] ${label}: click completed\n`);
      });
      const [, , response] = await Promise.all([actionPromise, dialogPromise, responsePromise]);
      process.stderr.write(`[P09 browser] ${label}: action and response completed\n`);
      return response;
    }

    async function selectStatus(value) {
      const urlPart = page.url().includes("all-blood-donation-request")
        ? "/donation-requests/management?"
        : "/donation-requests/my?";
      const label = value === "inprogress"
        ? "In progress"
        : value.charAt(0).toUpperCase() + value.slice(1);
      const responsePromise = waitForResponse(
        (response) =>
          response.url().includes(urlPart) &&
          new URL(response.url()).searchParams.get("status") === value,
        `Request history/queue filter "${value}"`,
      );
      await page
        .getByRole("group", { name: "Filter requests by status" })
        .getByRole("button", { name: label, exact: true })
        .click({ timeout });
      const response = await responsePromise;
      await expectStatus(response, 200, `Load status filter "${value}"`);
    }

    async function createViaApi(token, recipientName, hospital) {
      const response = await apiRequest(
        "POST",
        "/donation-requests",
        token,
        baseRequest(recipientName, hospital),
        { "content-type": "application/json" },
      );
      await expectStatus(response, 201, `Create disposable request "${recipientName}"`);
      return db.collection("donationRequests").findOne({
        requesterEmail: emails.owner,
        recipientName,
      });
    }

    async function cleanup() {
      mark("cleaning exact disposable records");
      const fixtures = await users
        .find({ email: { $in: emailList } }, { projection: { _id: 1, email: 1 } })
        .toArray();
      const ids = fixtures.map((fixture) => fixture._id);
      await db.collection("donationRequests").deleteMany({ requesterEmail: { $in: emailList } });
      for (const fixture of fixtures) {
        await db.collection("session").deleteMany({ userId: fixture._id });
        await db.collection("account").deleteMany({ userId: fixture._id });
        await users.deleteOne({ _id: fixture._id, email: fixture.email });
      }
      assert.equal(
        await db.collection("donationRequests").countDocuments({ requesterEmail: { $in: emailList } }),
        0,
        "Disposable request cleanup left test requests behind.",
      );
      assert.equal(await users.countDocuments({ email: { $in: emailList } }), 0, "Disposable user cleanup failed.");
      if (ids.length) {
        assert.equal(await db.collection("session").countDocuments({ userId: { $in: ids } }), 0);
        assert.equal(await db.collection("account").countDocuments({ userId: { $in: ids } }), 0);
      }
    }

    try {
      db = await pool.connect();
      users = db.collection("user");
      browser = await chromium.launch();
      page = await browser.newPage();
      page.setDefaultTimeout(timeout);
      page.setDefaultNavigationTimeout(timeout);
      page.on("pageerror", (error) => pageErrors.push(error.message));
      page.on("response", (response) => {
        if (new URL(response.url()).pathname !== "/api/auth/token") return;
        tokenResponses.push({
          status: response.status(),
          retryAfter: response.headers()["retry-after"] ?? null,
        });
        if (tokenResponses.length > 20) tokenResponses.shift();
      });

      mark("creating unique disposable identities");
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

      mark("donor creating and viewing a request");
      const ownerToken = await bearer(emails.owner);
      await navigate("/dashboard/create-donation-request");
      await visible(page.locator('input[name="recipientName"]'), "Request creation form");
      await checkRequestAnimation();
      await checkResponsiveLayout();
      await page.locator('input[name="recipientName"]').fill(testNames.owner);
      await page.locator('input[name="bloodGroup"][value="A+"]').check({ force: true });
      await page.locator('select[name="districtId"]').selectOption("47", { timeout });
      await page.locator('select[name="locationType"]').selectOption("cityCorporation", { timeout });
      await page.locator('select[name="cityCorporationId"]').selectOption("4", { timeout });
      await page.locator('input[name="hospital"]').fill(hospitals.owner);
      await page.locator('input[name="contactNumber"]').fill("01212345678");
      await page.locator('textarea[name="address"]').fill("Disposable private address");
      await page.locator('input[name="donationDate"]').fill("2030-01-01");
      await page.locator('input[name="donationTime"]').fill("12:00");
      await page.locator('textarea[name="message"]').fill("Disposable private message");
      await page.getByRole("button", { name: "Create request" }).click({ timeout });
      await visible(
        page.getByRole("alert").filter({ hasText: "valid Bangladesh mobile number" }),
        "Invalid contact number feedback",
      );
      await page.locator('input[name="contactNumber"]').fill("+880 1712345678");
      const createResponsePromise = waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/donation-requests" &&
          response.request().method() === "POST",
        "Donor request creation",
      );
      await page.getByRole("button", { name: "Create request" }).click({ timeout });
      const createResponse = await createResponsePromise;
      await expectStatus(createResponse, 201, "Create request in the browser");
      assert.equal(
        createResponse.request().postDataJSON().neededAt,
        "2030-01-01T06:00:00.000Z",
      );
      await waitForUrl("/dashboard/my-donation-requests");
      await visible(page.getByText(testNames.owner, { exact: true }), "New request in My Requests");
      const ownerRequest = await db.collection("donationRequests").findOne({
        requesterEmail: emails.owner,
        recipientName: testNames.owner,
      });
      assert(ownerRequest);
      assert.equal(ownerRequest.contactNumber, "01712345678");
      assert.equal(ownerRequest.locationType, "cityCorporation");
      assert.equal(ownerRequest.districtId, "47");
      assert.equal(ownerRequest.cityCorporationId, "4");
      assert.equal(ownerRequest.upazilaId, null);
      const ownerRequestCard = page.locator('[data-slot="card"]').filter({ hasText: testNames.owner });
      await visible(ownerRequestCard.getByText("Pending", { exact: true }), "Pending request status");

      mark("verifying another donor cannot cancel or see the owner's history");
      const donorToken = await bearer(emails.donor);
      await navigate("/dashboard/my-donation-requests");
      await visible(page.getByText("No donation requests", { exact: false }), "Other donor's empty request history");
      await navigate(`/donation-requests/${ownerRequest._id.toHexString()}`);
      await visible(page.getByText(testNames.owner, { exact: true }), "Public request detail for other donor");
      assert.equal(await page.locator('a[href^="tel:"]').count(), 0);
      assert.equal(await page.getByRole("button", { name: "Cancel request", exact: true }).count(), 0);
      const crossOwnerCancel = await apiRequest(
        "PATCH",
        `/donation-requests/${ownerRequest._id.toHexString()}/status`,
        donorToken,
        { status: "canceled" },
        { "content-type": "application/json", "if-match": "1" },
      );
      await expectStatus(crossOwnerCancel, 403, "Another donor cancelling the owner's request");
      let storedOwnerRequest = await db.collection("donationRequests").findOne({ _id: ownerRequest._id });
      assert.equal(storedOwnerRequest.status, "pending");

      mark("donor editing and canceling their pending request");
      await applySession(emails.owner);
      await navigate("/dashboard/my-donation-requests");
      await visible(ownerRequestCard, "Owner request history");
      await page.getByRole("link", { name: "Edit", exact: true }).click({ timeout });
      await visible(page.getByText("Edit donation request", { exact: true }), "Request editor");
      await visible(page.locator('input[name="contactNumber"]'), "Request phone field");
      await checkRequestAnimation();
      assert.equal(await page.locator('input[name="contactNumber"]').inputValue(), "01712345678");
      assert.equal(await page.locator('select[name="locationType"]').inputValue(), "cityCorporation");
      assert.equal(await page.locator('select[name="cityCorporationId"]').inputValue(), "4");
      await page.locator('input[name="recipientName"]').fill(testNames.owner + " Updated");
      const editResponsePromise = waitForResponse(
        (response) =>
          response.url().endsWith(`/donation-requests/${ownerRequest._id.toHexString()}`) &&
          response.request().method() === "PATCH",
        "Donor request edit",
      );
      await page.getByRole("button", { name: "Save changes" }).click({ timeout });
      await expectStatus(await editResponsePromise, 200, "Edit own request in the browser");
      await waitForUrl("/dashboard/my-donation-requests");
      const ownerUpdatedCard = page
        .locator('[data-slot="card"]')
        .filter({ hasText: testNames.owner + " Updated" });
      await visible(ownerUpdatedCard, "Updated request in history");

      storedOwnerRequest = await db.collection("donationRequests").findOne({ _id: ownerRequest._id });
      assert(storedOwnerRequest);
      await page.getByRole("link", { name: "Edit", exact: true }).click({ timeout });
      await visible(page.getByText("Edit donation request", { exact: true }), "Request editor before cancellation");
      const ownerCancelResponse = await confirmAndWait(
        page.getByRole("button", { name: "Cancel request", exact: true }),
        /cancel.*remain in your request history/i,
        "Owner cancellation dialog",
        (response) =>
          response.url().endsWith(`/donation-requests/${ownerRequest._id.toHexString()}/status`) &&
          response.request().method() === "PATCH",
        "Owner cancellation",
      );
      await expectStatus(ownerCancelResponse, 200, "Cancel own pending request in the browser");
      mark("owner cancellation returned HTTP 200");
      await waitForUrl("/dashboard/my-donation-requests");
      const ownerCanceledCard = page
        .locator('[data-slot="card"]')
        .filter({ hasText: testNames.owner + " Updated" });
      await visible(ownerCanceledCard, "Canceled request in owner history");
      await visible(ownerCanceledCard.getByText("Canceled", { exact: true }), "Canceled status badge");
      assert.equal(await page.getByRole("link", { name: "Edit", exact: true }).count(), 0);
      assert.equal(await page.getByRole("link", { name: "View", exact: true }).count(), 0);
      for (const action of ["Cancel request", "I can donate", "Mark done"])
        assert.equal(await page.getByRole("button", { name: action, exact: true }).count(), 0, action);
      const canceledOwnerRequest = await db.collection("donationRequests").findOne({ _id: ownerRequest._id });
      assert(canceledOwnerRequest);
      assert.equal(canceledOwnerRequest.status, "canceled");
      assert.equal(canceledOwnerRequest.address, "Disposable private address");
      assert.equal(canceledOwnerRequest.statusHistory.at(-1).fromStatus, "pending");
      assert.equal(canceledOwnerRequest.statusHistory.at(-1).toStatus, "canceled");
      await selectStatus("canceled");
      await visible(page.getByText(testNames.owner + " Updated", { exact: true }), "Canceled status filter result");

      mark("verifying canceled requests are absent from public and featured listings");
      const publicListResponse = await apiRequest("GET", "/donation-requests");
      await expectStatus(publicListResponse, 200, "Public request list");
      assert(!(await publicListResponse.json()).items.some((item) => item.id === ownerRequest._id.toHexString()));
      const featuredResponse = await apiRequest("GET", "/donation-requests/featured");
      await expectStatus(featuredResponse, 200, "Featured request list");
      assert(!(await featuredResponse.json()).items.some((item) => item.hospital === hospitals.owner));
      const canceledDelete = await apiRequest(
        "DELETE",
        `/donation-requests/${ownerRequest._id.toHexString()}`,
        ownerToken,
        undefined,
        { "if-match": String(canceledOwnerRequest.version) },
      );
      await expectStatus(canceledDelete, 404, "Removed permanent-delete route");
      assert.equal((await db.collection("donationRequests").findOne({ _id: ownerRequest._id })).status, "canceled");

      mark("admin managing and canceling an eligible pending request");
      const adminPending = await createViaApi(ownerToken, testNames.admin, hospitals.admin);
      assert(adminPending);
      const adminToken = await bearer(emails.admin);
      const adminCreate = await apiRequest(
        "POST",
        "/donation-requests",
        adminToken,
        baseRequest("P09 Admin Must Not Create", hospitals.admin),
        { "content-type": "application/json" },
      );
      await expectStatus(adminCreate, 403, "Admin request creation");
      await applySession(emails.admin);
      const adminQueueLoad = waitForResponse(
        (response) => {
          const url = new URL(response.url());
          return url.pathname === "/api/donation-requests/management" && !url.searchParams.has("status");
        },
        "Initial admin management queue",
      );
      await navigate("/dashboard/all-blood-donation-request");
      await visible(page.getByText("All donation requests", { exact: true }), "Admin management queue");
      await expectStatus(await adminQueueLoad, 200, "Initial admin management queue");
      await selectStatus("pending");
      const adminCard = page.locator('[data-slot="card"]').filter({ hasText: testNames.admin });
      await visible(adminCard, "Admin's pending request in management queue");
      await checkRequestAnimation();
      await checkResponsiveLayout();
      await captureManagementScreenshots("admin");
      const adminCancelResponse = await confirmAndWait(
        adminCard.getByRole("button", { name: "Cancel request", exact: true }),
        /remain in the database/i,
        "Admin cancellation dialog",
        (response) =>
          response.url().endsWith(`/donation-requests/${adminPending._id.toHexString()}/status`) &&
          response.request().method() === "PATCH",
        "Admin pending cancellation",
      );
      await expectStatus(adminCancelResponse, 200, "Admin cancel pending request");
      await visible(page.getByText("Request canceled.", { exact: true }), "Admin cancellation feedback");
      assert.equal(
        (await db.collection("donationRequests").findOne({ _id: adminPending._id })).status,
        "canceled",
      );
      assert.equal(await page.getByRole("link", { name: "Create request", exact: true }).count(), 0);
      await navigate("/dashboard/create-donation-request");
      await waitForUrl("/dashboard");

      mark("verifying volunteer pending restrictions");
      const volunteerPending = await createViaApi(ownerToken, testNames.volunteerPending, hospitals.volunteerPending);
      assert(volunteerPending);
      const volunteerInProgress = await createViaApi(
        ownerToken,
        testNames.volunteerInProgress,
        hospitals.volunteerInProgress,
      );
      assert(volunteerInProgress);
      mark("P10 donor confirmation and participant privacy");
      const detailPath = `/donation-requests/${volunteerInProgress._id}`;
      await page.context().clearCookies();
      const login = await page.request.post(origin + "/api/auth/sign-in/email", {
        timeout, headers: { origin }, data: { email: emails.donor, password },
      });
      assert.equal(login.status(), 200);
      await page.setViewportSize({ width: 360, height: 800 });
      await navigate(detailPath);
      const donate = page.getByRole("button", { name: "I can donate" });
      const dialog = page.getByRole("dialog");
      const rateLimitNotice = page.getByRole("alert").filter({ hasText: "rate-limited" });
      const missingPhoneNotice = page.getByRole("alert").filter({ hasText: "mobile number" });
      await donate.click();
      let firstResult = await Promise.race([
        missingPhoneNotice.waitFor().then(() => "phone-required"),
        rateLimitNotice.waitFor().then(() => "rate-limited"),
      ]);
      if (firstResult === "rate-limited") {
        await page.waitForTimeout(11000);
        await donate.click();
        await missingPhoneNotice.waitFor();
        firstResult = "phone-required";
      }
      assert.equal(firstResult, "phone-required");
      assert.equal(await page.getByRole("dialog").count(), 0);
      await page.getByRole("link", { name: "Update your profile" }).click();
      await visible(page.getByRole("button", { name: "Edit profile" }), "Profile page");
      await page.getByRole("button", { name: "Edit profile" }).click();
      const donorPhoneField = page.getByLabel("Mobile Number");
      assert.equal(await donorPhoneField.inputValue(), "");
      await donorPhoneField.fill("+880 1712345678");
      const profileSave = waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/users/me" &&
          response.request().method() === "PATCH",
        "donor profile phone save",
      );
      await page.getByRole("button", { name: "Save changes" }).click();
      assert.equal((await profileSave).status(), 200);
      await visible(page.getByText("Profile saved.", { exact: true }), "Profile phone feedback");
      assert.equal((await users.findOne({ email: emails.donor })).phoneNumber, "01712345678");
      await navigate(detailPath);
      await donate.click();
      const confirmationState = await Promise.race([
        dialog.waitFor({ state: "visible" }).then(() => "dialog"),
        rateLimitNotice.waitFor().then(() => "rate-limited"),
      ]);
      if (confirmationState === "rate-limited") {
        await page.waitForTimeout(11000);
        await donate.click();
      }
      await dialog.waitFor({ state: "visible" });
      for (const [label, value] of [
        ["Donor name", "P09 Browser Donor"],
        ["Donor email", emails.donor],
        ["Donor mobile number", "01712345678"],
      ]) {
        const field = dialog.getByLabel(label);
        assert(await field.inputValue() === value);
        assert.equal(await field.isEditable(), false);
      }
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await dialog.waitFor({ state: "hidden" });
      const readAssignment = () => db.collection("donationRequests").findOne({ _id: volunteerInProgress._id });
      assert.equal((await readAssignment()).status, "pending");
      await donate.click();
      const [confirmed] = await Promise.all([
        waitForResponse((r) => r.url().endsWith(detailPath + "/confirm") && r.request().method() === "POST", "claim"),
        dialog.getByRole("button", { name: "Confirm Donation" }).click(),
      ]);
      assert.equal(confirmed.status(), 200);
      await visible(page.getByText("Donation confirmed."), "claim feedback");
      await visible(page.getByText("In progress", { exact: true }), "in progress");
      await visible(page.getByText(emails.owner, { exact: true }), "requester email");
      await visible(page.locator('a[href="tel:' + volunteerInProgress.contactNumber + '"]'), "requester phone");
      const saved = await readAssignment();
      assert.equal(saved.status, "inprogress");
      assert(saved.assignedDonorEmail === emails.donor && saved.assignedDonorName === "P09 Browser Donor");
      assert.equal(saved.assignedDonorPhoneNumber, "01712345678");
      assert(saved.assignedDonorId.equals((await users.findOne({ email: emails.donor }))._id));
      await navigate("/dashboard/my-donation-requests");
      await page.getByRole("button", { name: "Assigned to me" }).click();
      await visible(page.getByText(testNames.volunteerInProgress, { exact: true }), "assigned history");
      await checkRequestAnimation();
      mark("P11 checking mobile assigned history and dashboard");
      await page.setViewportSize({ width: 320, height: 800 });
      await checkLayout();
      await checkTotals(0, 1);
      await page.waitForTimeout(11000);
      await page.route("**/api/auth/token", (route) =>
        route.fulfill({ status: 429, json: { message: "Too many verification requests." } }),
      );
      await navigate("/dashboard");
      await visible(
        page.getByRole("alert").filter({ hasText: "temporarily rate-limited" }),
        "Dashboard token throttle feedback",
      );
      await page.unroute("**/api/auth/token");
      await page.getByRole("button", { name: "Retry", exact: true }).click();
      await visible(
        page.getByRole("region", { name: "Donations assigned to me", exact: true }),
        "Dashboard metrics retry",
      );
      await visible(page.getByText("You accepted a donation"), "assignment event");
      assert.equal(await page.getByRole("region", { name: "Donations assigned to me" })
        .locator("dd").first().innerText(), "1");
      await applySession(emails.owner);
      await page.setViewportSize({ width: 1280, height: 900 });
      await navigate("/dashboard/my-donation-requests");
      await page.locator('a[href="' + detailPath + '"]').click();
      await visible(page.getByText(emails.donor, { exact: true }), "assigned email");
      await visible(page.getByText("P09 Browser Donor", { exact: true }), "assigned name");
      const assignedDonorCard = page
        .locator('[data-slot="card"]')
        .filter({ has: page.getByRole("heading", { name: "Assigned donor", exact: true }) });
      await visible(
        assignedDonorCard.locator('a[href="tel:01712345678"]'),
        "assigned donor phone",
      );
      await signup(emails.unrelated, "P10 Unrelated");
      await applySession(emails.unrelated);
      for (let attempt = 0; attempt < 2; attempt++) {
        const detailResponse = waitForResponse((response) =>
          response.url() === api + detailPath && response.request().method() === "GET",
          "unrelated detail read");
        await navigate(detailPath);
        const response = await detailResponse;
        if (!attempt && (response.status() === 401 || response.status() === 429 || response.status() >= 500)) {
          mark("retrying unrelated read after HTTP " + response.status());
          await new Promise((resolve) => setTimeout(resolve, 11000));
          continue;
        }
        assert.equal(response.status(), 403);
        assert.equal(await page.locator('a[href^="tel:"]').count(), 0);
        assert.equal(await page.getByText("01712345678", { exact: true }).count(), 0);
        break;
      }
      await visible(page.getByText("This request is no longer available to you."), "unrelated denial");
      assert.equal(await page.locator('a[href^="mailto:"],a[href^="tel:"]').count(), 0);
      mark("P11 empty unrelated history");
      await checkTotals(0, 0);
      await visible(page.getByText(/No recorded activity yet/), "empty activity");
      for (const scope of ["", "?scope=assigned"]) {
        await navigate("/dashboard/my-donation-requests" + scope);
        await visible(page.getByText("No donation requests", { exact: true }), "unrelated empty history");
        assert.equal(await page.locator("#request-list a[href^='/donation-requests/']").count(), 0);
      }
      const volunteerToken = await bearer(emails.volunteer);
      await applySession(emails.volunteer);
      const volunteerQueueLoad = waitForResponse(
        (response) => {
          const url = new URL(response.url());
          return url.pathname === "/api/donation-requests/management" && !url.searchParams.has("status");
        },
        "Initial volunteer management queue",
      );
      await navigate("/dashboard/all-blood-donation-request");
      await visible(page.getByText("Volunteer request queue", { exact: true }), "Volunteer management queue");
      await expectStatus(await volunteerQueueLoad, 200, "Initial volunteer management queue");
      await checkRequestAnimation();
      await selectStatus("pending");
      const volunteerPendingCard = page
        .locator('[data-slot="card"]')
        .filter({ hasText: testNames.volunteerPending });
      await visible(volunteerPendingCard, "Volunteer pending request in queue");
      assert.equal(await volunteerPendingCard.getByRole("link", { name: "Edit", exact: true }).count(), 0);
      assert.equal(await volunteerPendingCard.getByRole("button", { name: "Cancel request", exact: true }).count(), 0);
      assert.equal(await volunteerPendingCard.getByRole("button", { name: "I can donate", exact: true }).count(), 0);

      const volunteerCreate = await apiRequest(
        "POST",
        "/donation-requests",
        volunteerToken,
        baseRequest("P09 Volunteer Must Not Create", hospitals.volunteerPending),
        { "content-type": "application/json" },
      );
      await expectStatus(volunteerCreate, 403, "Volunteer request creation");
      const volunteerEdit = await apiRequest(
        "PATCH",
        `/donation-requests/${volunteerPending._id.toHexString()}`,
        volunteerToken,
        { recipientName: testNames.volunteerPending + " Edited" },
        { "content-type": "application/json", "if-match": "1" },
      );
      await expectStatus(volunteerEdit, 403, "Volunteer pending request edit");
      const volunteerCancelPending = await apiRequest(
        "PATCH",
        `/donation-requests/${volunteerPending._id.toHexString()}/status`,
        volunteerToken,
        { status: "canceled" },
        { "content-type": "application/json", "if-match": "1" },
      );
      await expectStatus(volunteerCancelPending, 403, "Volunteer pending cancellation");
      const volunteerClaim = await apiRequest(
        "POST",
        `/donation-requests/${volunteerPending._id.toHexString()}/confirm`,
        volunteerToken,
        {},
        { "content-type": "application/json", "if-match": "1" },
      );
      await expectStatus(volunteerClaim, 403, "Volunteer pending claim");
      assert.equal(
        (await db.collection("donationRequests").findOne({ _id: volunteerPending._id })).status,
        "pending",
      );
      await navigate("/dashboard/create-donation-request");
      await waitForUrl("/dashboard");

      mark("verifying unchanged volunteer in-progress resolution");
      const volunteerInProgressQueueLoad = waitForResponse(
        (response) => {
          const url = new URL(response.url());
          return url.pathname === "/api/donation-requests/management" && !url.searchParams.has("status");
        },
        "Reloaded volunteer management queue",
      );
      await navigate("/dashboard/all-blood-donation-request");
      await visible(page.getByText("Volunteer request queue", { exact: true }), "Volunteer management queue");
      await expectStatus(await volunteerInProgressQueueLoad, 200, "Reloaded volunteer management queue");
      await selectStatus("inprogress");
      const volunteerInProgressCard = page
        .locator('[data-slot="card"]')
        .filter({ hasText: testNames.volunteerInProgress });
      await visible(volunteerInProgressCard, "Assigned request in volunteer queue");
      await checkResponsiveLayout();
      await captureManagementScreenshots("volunteer");
      const volunteerCancelResponse = await confirmAndWait(
        volunteerInProgressCard.getByRole("button", { name: "Cancel request", exact: true }),
        /remain in the database/i,
        "Volunteer in-progress cancellation dialog",
        (response) =>
          response.url().endsWith(`/donation-requests/${volunteerInProgress._id.toHexString()}/status`) &&
          response.request().method() === "PATCH",
        "Volunteer in-progress resolution",
      );
      await expectStatus(volunteerCancelResponse, 200, "Existing volunteer in-progress cancellation");
      await visible(page.getByText("Request canceled.", { exact: true }), "Volunteer resolution feedback");
      const finalVolunteerRequest = await db
        .collection("donationRequests")
        .findOne({ _id: volunteerInProgress._id });
      assert.equal(finalVolunteerRequest.status, "canceled");
      assert.equal(finalVolunteerRequest.statusHistory.at(-1).fromStatus, "inprogress");
      assert.equal(finalVolunteerRequest.statusHistory.at(-1).toStatus, "canceled");

      mark("P11 real canceled totals and history paging");
      await applySession(emails.donor);
      await checkTotals(0, 1);
      await visible(page.getByText("Your donation was canceled"), "assigned cancellation");
      assert.equal(await page.getByRole("region", { name: "Donations assigned to me" })
        .locator("dd").last().innerText(), "1");
      await applySession(emails.owner);
      await checkTotals(4, 0);
      await visible(page.locator("#request-list h3").first(), "recent cards");
      await checkLayout();
      assert.equal(await page.locator("#request-list h3").count(), 3);
      for (const label of ["Fifth", "Sixth"])
        await createViaApi(ownerToken, label + suffix.slice(0, 6), hospitals.volunteerPending);
      await navigate("/dashboard/my-donation-requests");
      await visible(page.getByText("Page 1 of 2 · 6 requests"), "first history page");
      await checkLayout();
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await visible(page.getByText("Page 2 of 2 · 6 requests"), "second history page");
      await visible(page.getByText(testNames.owner + " Updated", { exact: true }), "oldest request");
      await selectStatus("canceled");
      await visible(page.getByText("Page 1 of 1 · 3 requests"), "filtered reset");
      await page.reload({ waitUntil: "domcontentloaded" });
      await visible(page.getByText("Page 1 of 1 · 3 requests"), "persisted filter");
      await page.setViewportSize({ width: 320, height: 800 });
      await checkLayout();
      mark("checking all canceled requests remain excluded from public feeds");
      const finalPublicResponse = await apiRequest("GET", "/donation-requests");
      await expectStatus(finalPublicResponse, 200, "Final public request list");
      const finalPublicIds = new Set((await finalPublicResponse.json()).items.map((item) => item.id));
      for (const request of [ownerRequest, adminPending, volunteerInProgress])
        assert(!finalPublicIds.has(request._id.toHexString()));
      const finalFeaturedResponse = await apiRequest("GET", "/donation-requests/featured");
      await expectStatus(finalFeaturedResponse, 200, "Final featured request list");
      const finalFeatured = await finalFeaturedResponse.json();
      for (const hospital of [hospitals.owner, hospitals.admin, hospitals.volunteerInProgress])
        assert(!finalFeatured.items.some((item) => item.hospital === hospital));
    } catch (error) {
      const alerts = page ? await page.locator('[role="alert"]').allTextContents().catch(() => []) : [];
      const details = [
        `stage=${stage}`,
        `url=${page?.url() ?? "<no page>"}`,
        `alerts=${alerts.join(" | ") || "<none>"}`,
        `pageErrors=${pageErrors.join(" | ") || "<none>"}`,
        `tokenResponses=${JSON.stringify(tokenResponses)}`,
        `cause=${error instanceof Error ? error.message : String(error)}`,
      ].join("; ");
      throw new Error(`P09 authenticated browser verification failed: ${details}`, { cause: error });
    } finally {
      try {
        if (db && users) await cleanup();
      } finally {
        try {
          await browser?.close();
        } finally {
          await pool.close();
        }
      }
    }
  },
);
