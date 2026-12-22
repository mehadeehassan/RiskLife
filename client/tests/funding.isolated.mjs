// Run from the root of an isolated production build (see docs/api-specification.md).
import process from "node:process";
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const origin = "http://127.0.0.1:33985";
const api = "http://127.0.0.1:43985/api";
const tranId = "a".repeat(30);
const contributorTranId = (index) => index.toString(16).padStart(30, "0");
const checkoutUrl = "https://sandbox.sslcommerz.com/gwprocess/v4/pay.php?fixture=1";

async function contrastRatio(locator) {
  return locator.evaluate((element) => {
    const view = element.ownerDocument.defaultView;
    if (!view) throw new Error("Missing browser window.");
    const parse = (value) => {
      const values = value.match(/[\d.]+/g)?.map(Number);
      if (!values || values.length < 3) throw new Error("Unsupported computed color.");
      return [values[0], values[1], values[2], values[3] ?? 1];
    };
    const over = (front, back) => {
      const alpha = front[3] + back[3] * (1 - front[3]);
      return alpha === 0 ? [0, 0, 0, 0] : [
        (front[0] * front[3] + back[0] * back[3] * (1 - front[3])) / alpha,
        (front[1] * front[3] + back[1] * back[3] * (1 - front[3])) / alpha,
        (front[2] * front[3] + back[2] * back[3] * (1 - front[3])) / alpha,
        alpha,
      ];
    };
    let background = [0, 0, 0, 0];
    for (let parent = element; parent; parent = parent.parentElement) {
      background = over(background, parse(view.getComputedStyle(parent).backgroundColor));
      if (background[3] >= 0.999) break;
    }
    const luminance = (color) => {
      const [red, green, blue] = color.slice(0, 3).map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const foreground = parse(view.getComputedStyle(element).color);
    const text = luminance(foreground);
    const surface = luminance(background);
    return {
      ratio: (Math.max(text, surface) + 0.05) / (Math.min(text, surface) + 0.05),
      foreground: foreground.slice(0, 3),
      background: background.slice(0, 3),
    };
  });
}

test("isolated funding UI guards, form, retries, checkout navigation and unverified returns", { timeout: 45000 }, async (t) => {
  let role = "donor";
  let tokenRequests = 0;
  const profile = {
    name: "Fixture Member", email: "fixture@example.invalid", phoneNumber: "01712345678",
  };
  const server = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/api/auth/token") {
      tokenRequests++;
      return res.end(JSON.stringify({ token: "fixture-" + tokenRequests }));
    }
    if (req.url === "/api/auth/me") return res.end(JSON.stringify({
      id: "fixture", role, status: "active", ...profile,
    }));
    res.writeHead(404).end();
  });
  server.listen(43985, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const child = spawn(process.execPath, [
    "node_modules/next/dist/bin/next", "start", "client", "-p", "33985", "-H", "127.0.0.1",
  ], { env: { ...process.env, NEXT_PUBLIC_API_URL: api }, stdio: "inherit" });
  t.after(() => child.kill());
  for (let n = 0; n < 30; n++) {
    if (child.exitCode !== null) assert.fail("Isolated build could not start");
    try {
      if ((await globalThis.fetch(origin + "/login")).ok) break;
    } catch { /* Wait for the new production listener. */ }
    await delay(300);
  }
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.setDefaultTimeout(5000);
  const submissions = [];
  const checkoutRecoveryCalls = [];
  const retryRequests = [];
  let retryResult = { status: 409, json: { state: "paid", code: "verified" } };
  let retryGate;
  let newTranId;
  const initialFundingTokens = [];
  let history = "normal";
  let payment = "pending";
  let ownerCheckCode = "pending";
  let adminCheckCode = "gateway_unavailable";
  let directorySize = 1;
  let ledgerError = false;
  let reads = 0;
  let checks = 0;
  let gatewayUnconfigured = false;
  let dashboardCounts = { pending: 0, inprogress: 0, done: 0, canceled: 0 };
  let dashboardActiveDonors = 4;
  let dashboardTotalPaidMinor = 12600;
  let dashboardUniqueContributors = 3;
  let dashboardDailyRequests = Array.from({ length: 30 }, (_, index) => ({
    date: "2026-11-" + String(index + 1).padStart(2, "0"), count: 0,
  }));
  let dashboardFundingAvailable = true;
  const firstRead = Promise.withResolvers();
  const firstSubmit = Promise.withResolvers();
  const mockRoute = async (route) => {
    const req = route.request();
    const url = req.url();
    if (url === checkoutUrl) return route.fulfill({ body: "Intercepted hosted checkout" });
    if (url.startsWith(origin + "/")) return route.continue();
    if (url === api + "/dashboard/metrics") {
      if (role === "donor") {
        return route.fulfill({ headers: { "Access-Control-Allow-Origin": origin }, json: {
          role,
          totalRequests: Object.values(dashboardCounts).reduce((sum, count) => sum + count, 0),
          requestCounts: dashboardCounts,
          assignedDonationCounts: dashboardCounts,
          totalAssigned: Object.values(dashboardCounts).reduce((sum, count) => sum + count, 0),
          dailyRequests: dashboardDailyRequests,
          recentActivity: [],
        } });
      }
      return route.fulfill({ headers: { "Access-Control-Allow-Origin": origin }, json: {
        role,
        totalRequests: Object.values(dashboardCounts).reduce((sum, count) => sum + count, 0),
        activeDonors: dashboardActiveDonors,
        ...(dashboardFundingAvailable
          ? {
              fundingAvailable: true, totalPaidMinor: dashboardTotalPaidMinor,
              uniqueContributors: dashboardUniqueContributors,
              fundingEnvironment: "sandbox",
            }
          : {
              fundingAvailable: false, totalPaidMinor: null, uniqueContributors: null,
              fundingEnvironment: null,
            }),
        requestCounts: dashboardCounts,
        dailyRequests: dashboardDailyRequests,
      } });
    }
    if (!url.startsWith(api + "/funding")) return route.abort();
    const headers = { "Access-Control-Allow-Origin": origin };
    const retryMatch = new globalThis.URL(url).pathname.match(/\/funding\/([a-f0-9]{30})\/retry$/);
    if (retryMatch) {
      assert.equal(req.method(), "POST");
      const body = req.postDataJSON();
      retryRequests.push({ tranId: retryMatch[1], body });
      if (retryGate) {
        const gate = retryGate;
        retryGate = undefined;
        gate.started.resolve();
        await gate.response.promise;
      }
      return route.fulfill({ status: retryResult.status, headers, json: retryResult.json });
    }
    if (url === api + "/funding?page=1" || url === api + "/funding/my?page=1")
      initialFundingTokens.push(req.headers()["authorization"]);
    if (url.startsWith(api + "/funding/reconciliation")) {
      assert.equal(role, "admin");
      if (req.method() === "POST") {
        assert(url.endsWith("/" + tranId));
        if (adminCheckCode === "verified") {
          payment = "paid";
          return route.fulfill({ headers, json: {
            checked: true, state: "paid", code: "verified", message: "Payment verified successfully.",
          } });
        }
        const status = adminCheckCode === "gateway_unavailable" || adminCheckCode === "gateway_configuration" ? 503 : 409;
        return route.fulfill({ status, headers, json: { error: "Safe fixture response.", code: adminCheckCode } });
      }
      const replaced = payment === "replaced";
      const items = payment === "paid" || replaced ? [] : [{
        tranId, payerName: "Historical contributor", state: payment, amountMinor: 1050,
        createdAt: "2026-01-01T12:00:00Z", lastCheckedAt: "2026-01-02T12:00:00Z",
        ...(payment === "review"
          ? { reconciliationAction: "review", reconciliationIssue: "gateway_ambiguous_transaction",
            gatewayResponseCategory: "ambiguous_transaction" }
          : { reconciliationAction: "retry", reconciliationIssue: "gateway_unavailable" }),
      }];
      return route.fulfill({ headers, json: {
        items, pageSize: 10, total: items.length, environment: "sandbox",
        replacedItems: replaced ? [{
          tranId, payerName: "Historical contributor", state: "pending", amountMinor: 1050,
          createdAt: "2026-01-01T12:00:00Z", replacedBy: String(8).repeat(30),
        }] : [],
        possibleDoublePayments: replaced
          ? [{ tranIds: [tranId, String(8).repeat(30)] }]
          : [],
      } });
    }
    if (url.endsWith("/" + tranId + "/reconcile")) {
      checks++;
      assert.equal(req.method(), "POST");
      if (ownerCheckCode === "failed") payment = "failed";
      else if (ownerCheckCode === "pending") payment = "pending";
      return route.fulfill({ headers, json: {
        checked: true, state: ownerCheckCode === "failed" ? "failed" : "pending",
        code: ownerCheckCode,
      } });
    }
    if (url.endsWith("/" + tranId)) {
      reads++;
      return route.fulfill({ headers, json: {
        tranId, state: payment, amountMinor: 1050,
        ...(payment === "replaced" && { replacedBy: String(8).repeat(30) }),
      } });
    }
    const receiptId = new globalThis.URL(url).pathname.match(/\/funding\/([a-f0-9]{30})$/)?.[1];
    if (receiptId) return route.fulfill({ headers, json: {
      tranId: receiptId, state: "paid", amountMinor: 1050, currency: "BDT",
      createdAt: "2026-01-01T12:00:00Z", updatedAt: "2026-01-02T12:00:00Z",
      verifiedAt: "2026-01-02T12:00:00Z",
    } });
    if (url.startsWith(api + "/funding?")) {
      await firstRead.promise;
      if (ledgerError) return route.fulfill({ headers, status: 503, json: {} });
      const entries = Array.from({ length: payment === "paid" ? directorySize : 0 }, (_, index) => ({
        payerName: "Contributor " + (index + 1), amountMinor: 1050, state: "paid",
        paidAt: "2026-12-22T00:00:00Z",
        ...(role === "admin" && { tranId: contributorTranId(index + 1) }),
      }));
      const current = Number(new globalThis.URL(url).searchParams.get("page"));
      return route.fulfill({ headers, json: {
        items: entries.slice((current - 1) * 10, current * 10), recent: entries.slice(0, 5),
        page: current, pageSize: 10, total: entries.length, uniqueContributors: Math.min(3, entries.length),
        environment: "sandbox", totalPaidMinor: entries.length * 1050,
      } });
    }
    if (req.method() === "POST") {
      submissions.push({ key: req.headers()["idempotency-key"], body: req.postDataJSON() });
      if (gatewayUnconfigured) {
        gatewayUnconfigured = false;
        return route.fulfill({ status: 503, headers, json: {
          code: "GATEWAY_NOT_CONFIGURED", checkoutFailureCategory: "gateway_configuration_missing",
        } });
      }
      if (submissions.length === 1) {
        await firstSubmit.promise;
        return route.fulfill({ status: 504, headers, json: {
          code: "CHECKOUT_UNCONFIRMED", state: "pending", tranId,
        } });
      }
      newTranId = submissions.length.toString(16).repeat(30);
      return route.fulfill({ status: 201, headers, json: {
        state: "pending", tranId: newTranId, checkoutUrl, environment: "sandbox",
      } });
    }
    if (url.endsWith("/checkout")) {
      checkoutRecoveryCalls.push(req.method());
      return route.fulfill({ status: 400, headers, json: { error: "Not found." } });
    }
    await firstRead.promise;
    if (history === "error") return route.fulfill({ status: 503, headers, json: {} });
    const second = url.includes("page=2");
    const states = history === "empty" ? [] :
      second ? ["paid", ...(newTranId ? ["pending"] : [])] : [payment, "failed", "canceled"];
    return route.fulfill({ headers, json: {
      items: states.map((state, i) => ({
        tranId: second
          ? i === 1 && newTranId ? newTranId : String(9).repeat(30)
          : i === 0 ? tranId : String(i).repeat(30),
        state, amountMinor: 1050, createdAt: "2026-01-01T12:00:00Z",
        ...(state === "review" ? {
          reconciliationAction: "review", reconciliationIssue: "gateway_ambiguous_transaction",
          gatewayResponseCategory: "ambiguous_transaction",
        } : {}),
      })),
      environment: "sandbox", total: states.length ? newTranId ? 5 : 4 : 0, pageSize: 3,
    } });
  };
  await page.context().route("**/*", mockRoute);
  await page.goto(origin + "/funding");
  await page.waitForURL((url) => url.pathname === "/login" && url.searchParams.get("next") === "/funding");
  await page.context().addCookies([{ name: "better-auth.session_token", value: "fixture", url: origin }]);
  await page.goto(origin + "/funding");
  await page.getByText("Loading funding history…").waitFor({ state: "attached" });
  await page.locator("#contributors").getByText("Loading contributions…").waitFor({ state: "attached" });
  firstRead.resolve();
  await page.getByText("No verified contributions yet.").waitFor();
  await page.getByText(tranId).waitFor();
  assert.equal(new Set(initialFundingTokens).size, 1,
    "concurrent funding reads share one in-flight auth token");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.getByText("Support RiskLife").waitFor();
  assert.equal(await page.getByLabel("Full name").inputValue(), profile.name);
  assert.equal(await page.getByLabel("Email address").inputValue(), profile.email);
  assert.equal(await page.getByLabel("Mobile number").inputValue(), profile.phoneNumber);
  assert.equal(await page.getByLabel("Full name").getAttribute("readonly"), null);
  assert.equal(await page.getByLabel("Email address").getAttribute("readonly"), "");
  for (const label of ["City", "Postcode", "Billing address", "Address"])
    assert.equal(await page.getByLabel(label, { exact: true }).count(), 0, label);
  await page.getByText("Cancelled", { exact: true }).waitFor();
  await page.getByText("Failed", { exact: true }).waitFor();
  await page.locator("section[aria-labelledby=history]").getByText(tranId).waitFor();
  await button("Next").click();
  await page.locator("section[aria-labelledby=history]").getByText("Verified", { exact: true }).waitFor();
  await button("Previous").click();
  await page.getByText("Page 1 of 2").waitFor();
  history = "error";
  await button("Refresh").click();
  await page.getByText(/Couldn’t load funding history/).waitFor();
  const historySection = page.locator("section[aria-labelledby=history]");
  const retryHistory = historySection.getByRole("button", { name: "Retry", exact: true });
  await retryHistory.waitFor({ state: "visible" });
  history = "empty";
  await retryHistory.click();
  await page.getByText("No funding history yet").waitFor();
  history = "normal";
  await button("Refresh").click();
  await page.getByText(tranId).waitFor();
  const ownerHistoryBeforeRetry = page.locator("section[aria-labelledby=history]");
  const rowPayAgain = ownerHistoryBeforeRetry.getByRole("button", { name: "Pay again" });
  const rowCheckStatus = ownerHistoryBeforeRetry.getByRole("button", { name: "Check status" });
  await rowPayAgain.waitFor();
  await rowCheckStatus.waitFor();
  assert.match(await rowCheckStatus.getAttribute("class"), /border-input/);
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), String(width));
    for (const control of [rowPayAgain, rowCheckStatus]) {
      await control.waitFor({ state: "visible" });
      const bounds = await control.evaluate((element) => {
        const { x, width: controlWidth } = element.getBoundingClientRect();
        return { x, width: controlWidth };
      });
      assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1, String(width));
    }
  }
  for (const dark of [false, true]) {
    await page.locator("html").evaluate((html, enabled) => html.classList.toggle("dark", enabled), dark);
    const ratio = await contrastRatio(rowPayAgain);
    assert(ratio.ratio >= 4.5, JSON.stringify({ dark, ...ratio }));
  }
  await page.locator("html").evaluate((html) => html.classList.remove("dark"));
  await rowPayAgain.click();
  const retryDialog = page.getByRole("dialog", { name: "Pay again?" });
  const retryDialogElement = page.locator("dialog[aria-labelledby=retry-payment-title]");
  const dialogPayAgain = retryDialog.getByRole("button", { name: "Pay again", exact: true });
  const retryWarning = retryDialog.locator("#retry-payment-warning");
  await retryDialog.getByText(/earlier payment may still complete/).waitFor();
  await retryDialog.getByText(/saved in your profile/).waitFor();
  assert.equal(await retryDialog.getByText("BDT 10.50", { exact: true }).count(), 1);
  assert.match(await retryDialogElement.getAttribute("class"), /m-auto/);
  assert.match(await retryDialogElement.getAttribute("class"), /max-h-\[90dvh\]/);
  assert.match(await retryDialogElement.getAttribute("class"), /w-\[min\(26rem,92vw\)\]/);
  assert.match(await retryDialogElement.getAttribute("class"), /overflow-auto/);
  assert.match(await retryDialogElement.evaluate((element) =>
    element.ownerDocument.defaultView.getComputedStyle(element, "::backdrop").backdropFilter), /blur/);
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const dialogBounds = await retryDialogElement.boundingBox();
    assert(dialogBounds, String(width));
    assert(Math.abs(dialogBounds.x + dialogBounds.width / 2 - width / 2) <= 1, `horizontal center at ${width}`);
    assert(Math.abs(dialogBounds.y + dialogBounds.height / 2 - 450) <= 1, `vertical center at ${width}`);
    assert(dialogBounds.width <= Math.min(width * 0.92, 416) + 1, `width at ${width}`);
    assert(dialogBounds.height <= 810 + 1, `height at ${width}`);
    const notNowBounds = await retryDialog.getByRole("button", { name: "Not now" }).boundingBox();
    const payAgainBounds = await dialogPayAgain.boundingBox();
    assert(notNowBounds && payAgainBounds && Math.abs(notNowBounds.width - payAgainBounds.width) <= 1,
      `equal action widths at ${width}`);
  }
  await page.keyboard.press("Tab");
  const focusedButton = await retryDialogElement.evaluate((element) => {
    const active = element.ownerDocument.activeElement?.closest("button");
    if (!active) return null;
    const style = element.ownerDocument.defaultView.getComputedStyle(active);
    return { visible: active.matches(":focus-visible"), outline: style.outlineStyle, width: style.outlineWidth };
  });
  assert(focusedButton?.visible && focusedButton.outline !== "none" && Number.parseFloat(focusedButton.width) >= 2,
    JSON.stringify(focusedButton));
  for (const dark of [false, true]) {
    await page.locator("html").evaluate((html, enabled) => html.classList.toggle("dark", enabled), dark);
    for (const control of [dialogPayAgain, retryWarning]) {
      const ratio = await contrastRatio(control);
      assert(ratio.ratio >= 4.5, JSON.stringify({ dark, ...ratio }));
    }
  }
  await page.locator("html").evaluate((html) => html.classList.remove("dark"));
  await page.keyboard.press("Escape");
  await retryDialogElement.waitFor({ state: "hidden" });
  await retryDialogElement.locator("#retry-payment-title").waitFor({ state: "detached" });
  assert.equal(await retryDialogElement.locator("#retry-payment-title").count(), 0);
  await rowPayAgain.click();
  const cancelRetryDialog = page.getByRole("dialog", { name: "Pay again?" });
  await cancelRetryDialog.getByRole("button", { name: "Not now" }).click();
  await retryDialogElement.waitFor({ state: "hidden" });
  await retryDialogElement.locator("#retry-payment-title").waitFor({ state: "detached" });
  assert.equal(await retryDialogElement.locator("#retry-payment-title").count(), 0);
  await rowPayAgain.click();
  const finalRetryDialog = page.getByRole("dialog", { name: "Pay again?" });
  const finalPayAgain = finalRetryDialog.getByRole("button", { name: "Pay again", exact: true });
  const retryGateForSubmit = { started: Promise.withResolvers(), response: Promise.withResolvers() };
  retryGate = retryGateForSubmit;
  await finalPayAgain.click();
  await retryGateForSubmit.started.promise;
  const openingButton = finalRetryDialog.getByRole("button", { name: "Opening…" });
  const notNowButton = finalRetryDialog.getByRole("button", { name: "Not now" });
  await openingButton.waitFor();
  assert(await openingButton.isDisabled());
  assert(await notNowButton.isDisabled());
  await page.keyboard.press("Escape");
  assert.equal(await retryDialogElement.evaluate((element) => element.open), true);
  retryGateForSubmit.response.resolve();
  await page.getByText("Payment verified successfully.", { exact: true }).waitFor();
  assert.equal(new globalThis.URL(page.url()).pathname, "/funding", "a paid result must not redirect");
  assert.deepEqual(retryRequests, [{ tranId, body: { phone: profile.phoneNumber } }]);
  const amount = page.getByLabel("Amount (BDT)");
  const presets = ["৳100", "৳500", "৳1,000", "৳2,500"];
  for (const [index, label] of presets.entries()) {
    await button(label).click();
    assert.equal(await amount.inputValue(), ["100", "500", "1000", "2500"][index]);
    assert.equal(await button(label).getAttribute("aria-pressed"), "true");
    for (const other of presets.filter((value) => value !== label))
      assert.equal(await button(other).getAttribute("aria-pressed"), "false");
  }
  await amount.fill("125.05");
  for (const label of presets)
    assert.equal(await button(label).getAttribute("aria-pressed"), "false");
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert(await amount.isVisible());
    assert(await button("Proceed to Payment").isVisible());
    assert(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), String(width));
  }
  const submit = page.getByRole("button", { name: "Proceed to Payment" });
  await amount.fill("9");
  await page.getByLabel("Mobile number").fill("01712345678");
  await submit.click();
  await page.getByText(/Enter BDT 10/).waitFor();
  assert.equal(submissions.length, 0);
  await amount.fill("100");
  await page.getByLabel("Mobile number").fill("not-a-mobile");
  await submit.click();
  await page.getByText(/valid Bangladesh mobile number/).waitFor();
  assert.equal(submissions.length, 0);
  await amount.fill("125.05");
  await page.getByLabel("Mobile number").fill("01712345678");
  await page.getByText("BDT 125.05").waitFor();
  await submit.click();
  await button("Opening checkout…").waitFor();
  assert(await button("Opening checkout…").isDisabled());
  firstSubmit.resolve();
  await page.locator("#checkout-summary").getByRole("status").waitFor();
  assert(await submit.isDisabled());
  assert.equal(await page.getByText("Saved payment attempts").count(), 0);
  assert.equal(await button("Recover attempt").count(), 0);
  assert.deepEqual(await page.evaluate(() => Object.keys(globalThis.localStorage)
    .filter((key) => key.startsWith("risklife.funding."))), []);
  assert.deepEqual(await page.evaluate(() => Object.keys(globalThis.sessionStorage)
    .filter((key) => key.startsWith("risklife.funding."))), []);
  assert.deepEqual(submissions[0].body, {
    amount: "125.05", currency: "BDT", phone: "01712345678", name: "Fixture Member",
  });
  await page.reload();
  const ownerHistory = page.locator("section[aria-labelledby=history]");
  await ownerHistory.getByText(tranId).waitFor();
  await ownerHistory.getByRole("button", { name: "Check status" }).click();
  await page.getByText("Payment is still pending.", { exact: true }).waitFor();
  ownerCheckCode = "failed";
  await ownerHistory.getByRole("button", { name: "Check status" }).click();
  await page.getByText("Gateway confirms payment failed.", { exact: true }).waitFor();
  await page.waitForFunction(() => [...globalThis.document.querySelectorAll("button")]
    .some((item) => item.textContent?.trim() === "Proceed to Payment" && !item.disabled));
  await amount.fill("150");
  await page.getByLabel("Mobile number").fill("01812345678");
  await page.getByLabel("Full name").fill("Updated Receipt Name");
  await submit.click();
  await page.waitForURL(checkoutUrl);
  assert.equal(submissions.length, 2);
  assert.notEqual(submissions[1].key, submissions[0].key);
  assert.deepEqual(submissions[1].body, {
    amount: "150.00", currency: "BDT", phone: "01812345678", name: "Updated Receipt Name",
  });
  assert.deepEqual(checkoutRecoveryCalls, []);
  payment = "pending";
  for (const [outcome, text] of [["cancel", /Cancellation reported/], ["fail", /Failure reported/],
    ["success", /Awaiting verification/]]) {
    await page.goto(origin + "/funding?outcome=" + outcome + "&tranId=" + tranId);
    await page.getByText(text).waitFor();
    await page.getByText(/Returned checkout.*pending/).waitFor();
    assert.equal(await page.getByText(/payment successful/i).count(), 0);
  }
  payment = "replaced";
  await page.goto(origin + "/funding?outcome=cancel&tranId=" + tranId);
  await page.getByText("Paid through a newer attempt", { exact: true }).waitFor();
  await page.getByRole("link", { name: String(8).repeat(30) }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Pay again" }).count(), 0);
  payment = "review";
  ownerCheckCode = "pending";
  await page.goto(origin + "/funding");
  await ownerHistory.getByText("Awaiting verification", { exact: true }).waitFor();
  assert.equal(await ownerHistory.getByText(/gateway_ambiguous_transaction|ambiguous transaction/i).count(), 0);
  await page.reload();
  await ownerHistory.getByText(tranId).waitFor();
  await button("Next").click();
  await ownerHistory.getByText(newTranId, { exact: true }).waitFor();
  await ownerHistory.getByText("Pending", { exact: true }).waitFor();
  await button("Previous").click();
  await ownerHistory.getByRole("button", { name: "Check payment" }).click();
  await page.getByText("Payment is still pending.", { exact: true }).waitFor();
  await page.waitForFunction(() => [...globalThis.document.querySelectorAll("button")]
    .some((button) => button.textContent?.trim() === "Check status" && !button.disabled));
  assert.equal(payment, "pending");
  await button("Check status").click();
  await page.getByText("Payment is still pending.", { exact: true }).waitFor();
  await page.waitForFunction(() => [...globalThis.document.querySelectorAll("button")]
    .some((button) => button.textContent?.trim() === "Check status" && !button.disabled));
  ownerCheckCode = "failed";
  await button("Check status").click();
  await page.getByText("Gateway confirms payment failed.", { exact: true }).waitFor();
  assert.equal(checks, 5);
  payment = "paid";
  await page.reload();
  await page.getByText("Sandbox total · BDT 10.50").waitFor();
  await page.locator("section[aria-labelledby=history]").getByText("Verified", { exact: true }).waitFor();
  await page.getByRole("table", { name: "Verified contributions in BDT" }).waitFor();
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), String(width));
  }
  const terminalReads = reads;
  await delay(4300);
  assert.equal(reads, terminalReads);
  for (const [state, label] of [["risk_hold", "Under review"], ["canceled", "Cancelled"], ["failed", "Failed"]]) {
    payment = state;
    await page.reload();
    await page.locator("section[aria-labelledby=history]").getByText(label, { exact: true }).first().waitFor();
    assert.equal(await page.getByText("Payment verified").count(), 0);
  }
  assert.equal(await button("Recheck").count(), 0);
  role = "volunteer";
  await page.goto(origin + "/funding");
  await page.getByText("Verified community funding").waitFor();
  assert.equal(await page.getByText("Payment follow-up").count(), 0);
  role = "admin";
  payment = "replaced";
  await page.goto(origin + "/funding");
  const followup = page.locator("section[aria-labelledby=reconciliation]");
  await followup.getByRole("heading", { name: "Payment follow-up" }).waitFor();
  await followup.getByText("Possible double payment", { exact: true }).waitFor();
  await followup.getByText("Replaced attempts", { exact: true }).click();
  await followup.getByText(/Paid through/).waitFor();
  assert.equal(await followup.getByRole("button", { name: "Recheck" }).count(), 1);
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), String(width));
    for (const link of await followup.getByRole("link").all()) {
      const bounds = await link.boundingBox();
      assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1, String(width));
    }
  }
  adminCheckCode = "verified";
  await followup.getByRole("button", { name: "Recheck" }).click();
  await page.getByText("Payment verified successfully.", { exact: true }).waitFor();
  await followup.getByText("No payment follow-up items").waitFor();
  payment = "review";
  adminCheckCode = "gateway_unavailable";
  await page.reload();
  await page.getByText("Historical contributor").waitFor();
  await page.getByText(/gateway ambiguous transaction/).waitFor();
  await page.setViewportSize({ width: 320, height: 900 });
  assert(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth));
  await button("Recheck").click();
  await page.getByText("Could not contact SSLCommerz; try again later.", { exact: true }).waitFor();
  adminCheckCode = "gateway_configuration";
  await button("Recheck").click();
  await page.getByText("Gateway credentials or configuration need attention.", { exact: true }).waitFor();
  adminCheckCode = "manual_review";
  await button("Recheck").click();
  await page.getByText(/We could not confirm the payment status yet/).first().waitFor();
  adminCheckCode = "verified";
  await button("Recheck").click();
  await page.getByText("Payment verified successfully.", { exact: true }).waitFor();
  await page.getByText("No payment follow-up items").waitFor();
  await page.getByText("Sandbox total · BDT 10.50").waitFor();
  await page.reload();
  await page.locator("section[aria-labelledby=history]").getByText("Verified", { exact: true }).waitFor();
  directorySize = 12;
  await page.goto(origin + "/dashboard");
  const welcome = page.getByRole("region", { name: "Staff welcome" });
  await welcome.waitFor();
  assert.match(await welcome.innerText(), /Welcome back/);
  const summary = page.getByRole("region", { name: "Staff summary" });
  const cardGroups = summary.getByRole("group");
  await summary.waitFor();
  assert.equal(await cardGroups.count(), 3);
  for (const label of ["Active Donors", "Total Requests", "Verified BDT Funding"])
    await summary.getByRole("group", { name: label }).waitFor();
  await summary.getByText("BDT 126.00", { exact: true }).waitFor();
  await summary.getByText("4", { exact: true }).waitFor();
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), String(width));
    for (const cardGroup of await cardGroups.all()) {
      const bounds = await cardGroup.boundingBox();
      assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1, String(width));
    }
  }
  const card = page.locator('a[href="/funding#contributors"]');
  await card.waitFor();
  assert.match(await card.innerText(), /126\.00/);
  assert.match(await card.innerText(), /3 unique contributors.*Sandbox/s);
  const statusSummary = page.getByRole("list", { name: "Request counts by status" });
  for (const [label, count] of [["Pending", "0"], ["In Progress", "0"], ["Done", "0"], ["Canceled", "0"]]) {
    const item = statusSummary.getByRole("listitem").filter({ hasText: label });
    await item.getByText(count, { exact: true }).waitFor();
  }
  await page.getByText("No requests have been created yet.", { exact: true }).waitFor();
  await page.getByText("No requests were created in the last 30 days.", { exact: true }).waitFor();
  dashboardCounts = { pending: 3, inprogress: 2, done: 4, canceled: 1 };
  dashboardDailyRequests = dashboardDailyRequests.map((entry, index) => ({ ...entry, count: index === 29 ? 2 : 0 }));
  await page.reload();
  await page.getByRole("group", {
    name: "Bar chart showing request counts by status",
  }).waitFor();
  for (const [label, count] of [["Pending", "3"], ["In Progress", "2"], ["Done", "4"], ["Canceled", "1"]]) {
    const item = page.getByRole("list", { name: "Request counts by status" }).getByRole("listitem")
      .filter({ hasText: label });
    await item.getByText(count, { exact: true }).waitFor();
  }
  await page.getByRole("group", {
    name: "Line chart showing requests created per day over the last 30 Bangladesh calendar days",
  }).waitFor();
  dashboardFundingAvailable = false;
  await page.reload();
  await page.getByRole("group", { name: "Verified BDT Funding" }).getByText("Unavailable", { exact: true }).waitFor();
  await page.getByText("Funding configuration is unavailable.", { exact: true }).waitFor();
  assert.equal(await page.getByText("BDT 0.00", { exact: true }).count(), 0);
  dashboardFundingAvailable = true;
  dashboardCounts = { pending: 0, inprogress: 0, done: 0, canceled: 0 };
  dashboardDailyRequests = dashboardDailyRequests.map((entry) => ({ ...entry, count: 0 }));
  dashboardActiveDonors = 0;
  dashboardTotalPaidMinor = 0;
  dashboardUniqueContributors = 0;
  role = "volunteer";
  await page.reload();
  await page.getByRole("region", { name: "Staff welcome" }).waitFor();
  await page.getByRole("group", { name: "Verified BDT Funding" }).waitFor();
  assert.equal(await summary.getByRole("group").count(), 3);
  await summary.getByRole("group", { name: "Active Donors" }).getByText("0", { exact: true }).waitFor();
  await summary.getByRole("group", { name: "Total Requests" }).getByText("0", { exact: true }).waitFor();
  await summary.getByRole("group", { name: "Verified BDT Funding" }).getByText("BDT 0.00", { exact: true }).waitFor();
  assert.equal(await page.getByRole("group", { name: "Verified BDT Funding" }).count(), 1);
  dashboardActiveDonors = 4;
  dashboardTotalPaidMinor = 12600;
  dashboardUniqueContributors = 3;
  role = "admin";
  await page.reload();
  await page.getByRole("region", { name: "Staff welcome" }).waitFor();
  ledgerError = true;
  await card.click();
  await page.waitForURL(origin + "/funding#contributors");
  const directory = page.locator("#contributors");
  const recent = page.getByRole("region", { name: "Recent contributors" });
  await directory.getByRole("button", { name: "Retry ledger" }).waitFor();
  ledgerError = false;
  await directory.getByRole("button", { name: "Retry ledger" }).click();
  await directory.getByText(/Sandbox total · BDT 126.00/).waitFor();
  assert.equal(await recent.getByRole("button").count(), 5);
  assert.equal(await directory.getByRole("row").count(), 10);
  assert.equal(await recent.getByText(tranId).count(), 0);
  assert.equal(await directory.getByText(tranId).count(), 0);
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const firstContributor = directory.getByRole("row").first().getByRole("button");
    const name = await firstContributor.locator("strong").first().boundingBox();
    const reference = firstContributor.getByText(contributorTranId(1), { exact: true });
    await reference.waitFor();
    await firstContributor.getByText("Transaction ID", { exact: true }).waitFor();
    const id = await reference.boundingBox();
    assert.ok(name && id, `Contributor reference should be visible at ${width}px`);
    assert.ok(Math.abs(name.x - id.x) <= 1, `Transaction ID should align with contributor at ${width}px`);
  }
  const dialog = page.getByRole("dialog", { name: "Contribution details" });
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await recent.getByRole("button").first().press("Enter");
    await dialog.getByText("Contributor 1").waitFor();
    await dialog.getByText("Funding date").waitFor();
    await dialog.getByText(contributorTranId(1), { exact: true }).waitFor();
    await dialog.getByText("Verified at").waitFor();
    assert(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth));
    await page.keyboard.press("Escape");
    await page.locator("dialog[aria-labelledby=contribution-title]").waitFor({ state: "detached" });
    assert(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), String(width));
  }
  await button("Next entries").click();
  await directory.getByText("Contributor 12", { exact: true }).waitFor();
  assert.equal(await directory.getByRole("row").count(), 2);
  assert(await button("Next entries").isDisabled());
  await recent.getByText("Contributor 1", { exact: true }).waitFor();
  await directory.getByRole("button", { name: /Contributor 12/ }).click();
  await dialog.getByText("Contributor 12").waitFor();
  assert.equal(await dialog.getByText(contributorTranId(12), { exact: true }).count(), 1);
  await dialog.getByText("Payment state").waitFor();
  await dialog.getByText("Verified at").waitFor();
  await button("Close details").click();
  await page.locator("dialog[aria-labelledby=contribution-title]").waitFor({ state: "detached" });
  await button("Previous entries").click();
  await directory.getByText("Contributor 1", { exact: true }).waitFor();
  assert(await button("Previous entries").isDisabled());
  role = "volunteer";
  payment = "paid";
  await page.goto(origin + "/funding");
  const memberRecent = page.getByRole("region", { name: "Recent contributors" });
  const memberDirectory = page.locator("#contributors");
  await memberRecent.getByText("Contributor 1", { exact: true }).waitFor();
  assert.equal(await memberRecent.getByText(contributorTranId(1), { exact: true }).count(), 0);
  assert.equal(await memberDirectory.getByText(contributorTranId(1), { exact: true }).count(), 0);
  await page.locator("section[aria-labelledby=history]").getByText(tranId).waitFor();
  await memberRecent.getByRole("button").first().click();
  const memberDialog = page.getByRole("dialog", { name: "Contribution details" });
  await memberDialog.getByText("Funding date").waitFor();
  assert.equal(await memberDialog.getByText("Transaction ID", { exact: true }).count(), 0);
  assert.equal(await memberDialog.getByText("Verified at", { exact: true }).count(), 0);
  await button("Close details").click();
  await page.locator("dialog[aria-labelledby=contribution-title]").waitFor({ state: "detached" });

  role = "donor";
  profile.name = "";
  profile.email = "";
  profile.phoneNumber = "";
  const formContext = await browser.newContext({ serviceWorkers: "block" });
  t.after(() => formContext.close());
  formContext.setDefaultTimeout(5000);
  await formContext.addCookies([{ name: "better-auth.session_token", value: "fixture", url: origin }]);
  await formContext.route("**/*", mockRoute);
  const formPage = await formContext.newPage();
  formPage.setDefaultTimeout(5000);
  await formPage.goto(origin + "/funding");
  const name = formPage.getByLabel("Full name");
  const email = formPage.getByLabel("Email address");
  const phone = formPage.getByLabel("Mobile number");
  await name.waitFor();
  assert.equal(await name.inputValue(), "");
  assert.equal(await email.inputValue(), "");
  assert.equal(await phone.inputValue(), "");
  await formPage.getByText(/Your account needs a valid email address/).waitFor();
  await name.fill("Fallback Receipt Name");
  await phone.fill("01712345678");
  const missingAmount = formPage.getByLabel("Amount (BDT)");
  await missingAmount.fill("500000.01");
  await formPage.getByRole("button", { name: "Proceed to Payment" }).click();
  await formPage.getByText(/Enter BDT 10/).waitFor();
  await missingAmount.fill("500");
  await formPage.getByRole("button", { name: "Proceed to Payment" }).click();
  await formPage.getByText(/valid email address.*before you can contribute/).waitFor();
  assert.equal(submissions.length, 2);
  payment = "pending";
  retryResult = { status: 201, json: { state: "pending", tranId: "b".repeat(30), checkoutUrl, environment: "sandbox" } };
  await formPage.goto(origin + "/funding?outcome=cancel&tranId=" + tranId);
  const cancellationBanner = formPage.getByRole("status").filter({ hasText: "Cancellation reported" });
  const bannerPayAgain = cancellationBanner.getByRole("button", { name: "Pay again" });
  const bannerCheckStatus = cancellationBanner.getByRole("button", { name: "Check status" });
  await bannerPayAgain.waitFor();
  for (const width of [320, 375, 768, 1024, 1440]) {
    await formPage.setViewportSize({ width, height: 900 });
    assert(await formPage.evaluate(() =>
      globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), String(width));
    const payBounds = await bannerPayAgain.boundingBox();
    const statusBounds = await bannerCheckStatus.boundingBox();
    assert(payBounds && statusBounds && payBounds.x >= 0 && statusBounds.x >= 0 &&
      payBounds.x + payBounds.width <= width + 1 && statusBounds.x + statusBounds.width <= width + 1,
    `return actions fit at ${width}`);
    const overlap = payBounds.x < statusBounds.x + statusBounds.width &&
      payBounds.x + payBounds.width > statusBounds.x &&
      payBounds.y < statusBounds.y + statusBounds.height &&
      payBounds.y + payBounds.height > statusBounds.y;
    assert.equal(overlap, false, `return actions overlap at ${width}`);
  }
  for (const dark of [false, true]) {
    await formPage.locator("html").evaluate((html, enabled) => html.classList.toggle("dark", enabled), dark);
    const ratio = await contrastRatio(bannerPayAgain);
    assert(ratio.ratio >= 4.5, JSON.stringify({ dark, ...ratio }));
  }
  await formPage.locator("html").evaluate((html) => html.classList.remove("dark"));
  await formPage.setViewportSize({ width: 1280, height: 720 });
  await bannerPayAgain.click();
  const returnRetryDialog = formPage.getByRole("dialog", { name: "Pay again?" });
  const retryPhone = returnRetryDialog.getByLabel("Mobile number");
  await retryPhone.waitFor();
  assert.equal(await retryPhone.inputValue(), "");
  const returnDialogElement = formPage.locator("dialog[aria-labelledby=retry-payment-title]");
  for (const width of [320, 375, 768, 1024, 1440]) {
    await formPage.setViewportSize({ width, height: 900 });
    const dialogBounds = await returnDialogElement.boundingBox();
    const phoneBounds = await retryPhone.boundingBox();
    assert(dialogBounds && phoneBounds, String(width));
    assert(Math.abs(dialogBounds.x + dialogBounds.width / 2 - width / 2) <= 1, `fallback dialog center at ${width}`);
    assert(phoneBounds.x >= dialogBounds.x && phoneBounds.x + phoneBounds.width <= dialogBounds.x + dialogBounds.width + 1,
      `fallback input fits at ${width}`);
    assert(await formPage.evaluate(() =>
      globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), String(width));
  }
  await formPage.setViewportSize({ width: 1280, height: 720 });
  await retryPhone.fill("not-a-mobile");
  const retriesBeforeValidation = retryRequests.length;
  await returnRetryDialog.getByRole("button", { name: "Pay again", exact: true }).click();
  await returnRetryDialog.getByText(/valid Bangladesh mobile number/).waitFor();
  assert.equal(retryRequests.length, retriesBeforeValidation);
  await retryPhone.fill("01712345678");
  await returnRetryDialog.getByRole("button", { name: "Pay again", exact: true }).click();
  await formPage.waitForURL(checkoutUrl);
  assert.deepEqual(retryRequests.at(-1), { tranId, body: { phone: "01712345678" } });
  profile.name = "Fixture Member";
  profile.email = "fixture@example.invalid";
  profile.phoneNumber = "01712345678";
  const intentContext = await browser.newContext({ serviceWorkers: "block" });
  t.after(() => intentContext.close());
  intentContext.setDefaultTimeout(5000);
  await intentContext.addCookies([{ name: "better-auth.session_token", value: "fixture", url: origin }]);
  await intentContext.route("**/*", mockRoute);
  const intentPage = await intentContext.newPage();
  const secondIntentPage = await intentContext.newPage();
  intentPage.setDefaultTimeout(5000);
  secondIntentPage.setDefaultTimeout(5000);
  await intentPage.goto(origin + "/funding");
  await secondIntentPage.goto(origin + "/funding");
  await intentPage.getByLabel("Full name").waitFor();
  await secondIntentPage.getByLabel("Full name").waitFor();
  gatewayUnconfigured = true;
  await intentPage.getByLabel("Amount (BDT)").fill("500");
  await intentPage.getByRole("button", { name: "Proceed to Payment" }).click();
  await intentPage.getByRole("region", { name: "Checkout summary" })
    .getByText(/SSLCommerz checkout is not configured/).waitFor();
  assert.equal(await intentPage.getByRole("button", { name: "Proceed to Payment" }).isDisabled(), false);
  const unconfiguredKey = submissions.at(-1).key;
  await intentPage.getByRole("button", { name: "Proceed to Payment" }).click();
  await intentPage.waitForURL(checkoutUrl);
  const firstIntent = submissions.at(-1);
  assert.notEqual(firstIntent.key, unconfiguredKey);
  await secondIntentPage.getByLabel("Amount (BDT)").fill("500");
  await secondIntentPage.getByRole("button", { name: "Proceed to Payment" }).click();
  await secondIntentPage.waitForURL(checkoutUrl);
  const secondIntent = submissions.at(-1);
  assert.notEqual(firstIntent.key, secondIntent.key);
  assert.deepEqual(firstIntent.body, secondIntent.body);
  assert.deepEqual(checkoutRecoveryCalls, []);
  assert.deepEqual(await intentPage.evaluate(() => Object.keys(globalThis.localStorage)
    .filter((key) => key.startsWith("risklife.funding."))), []);
  assert.deepEqual(await intentPage.evaluate(() => Object.keys(globalThis.sessionStorage)
    .filter((key) => key.startsWith("risklife.funding."))), []);

  role = "donor";
  await page.goto(origin + "/dashboard");
  await page.getByText("Follow requests you created and the donations you accepted.").waitFor();
  await page.getByRole("region", { name: "Donor activity" }).waitFor();
  await page.getByText(/No recorded activity yet/).waitFor();
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert(
      await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth),
      `donor dashboard at ${width}px`,
    );
  }
});
