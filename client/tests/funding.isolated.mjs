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
  const lookups = [];
  let newTranId;
  const initialFundingTokens = [];
  let recovery = "missing";
  let history = "normal";
  let payment = "pending";
  let ownerCheckCode = "pending";
  let adminCheckCode = "gateway_unavailable";
  let directorySize = 1;
  let ledgerError = false;
  let reads = 0;
  let checks = 0;
  const firstRead = Promise.withResolvers();
  const firstSubmit = Promise.withResolvers();
  const mockRoute = async (route) => {
    const req = route.request();
    const url = req.url();
    if (url === checkoutUrl) return route.fulfill({ body: "Intercepted hosted checkout" });
    if (url.startsWith(origin + "/")) return route.continue();
    if (url === api + "/dashboard/metrics") {
      return route.fulfill({ headers: { "Access-Control-Allow-Origin": origin }, json: {
        role, totalRequests: 0, activeDonors: 4, totalPaidMinor: 12600, uniqueContributors: 3,
        fundingEnvironment: "sandbox", requestCounts: { pending: 0, inprogress: 0, done: 0, canceled: 0 },
        dailyRequests: Array.from({ length: 30 }, (_, index) => ({
          date: "2026-11-" + String(index + 1).padStart(2, "0"), count: 0,
        })),
      } });
    }
    if (!url.startsWith(api + "/funding")) return route.abort();
    if (url === api + "/funding?page=1" || url === api + "/funding/my?page=1")
      initialFundingTokens.push(req.headers()["authorization"]);
    const headers = { "Access-Control-Allow-Origin": origin };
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
      const items = payment === "paid" ? [] : [{
        tranId, payerName: "Historical contributor", state: payment, amountMinor: 1050,
        createdAt: "2026-01-01T12:00:00Z", lastCheckedAt: "2026-01-02T12:00:00Z",
        ...(payment === "review"
          ? { reconciliationAction: "review", reconciliationIssue: "gateway_ambiguous_transaction",
            gatewayResponseCategory: "ambiguous_transaction" }
          : { reconciliationAction: "retry", reconciliationIssue: "gateway_unavailable" }),
      }];
      return route.fulfill({ headers, json: { items, pageSize: 10, total: items.length, environment: "sandbox" } });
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
      return route.fulfill({ headers, json: { tranId, state: payment, amountMinor: 1050 } });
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
      if (submissions.length === 1) {
        await firstSubmit.promise;
        return route.fulfill({ status: 504, headers, json: {} });
      }
      if (submissions.length === 2)
        return route.fulfill({ status: 422, headers, json: {
          code: "CHECKOUT_REJECTED", state: "pending",
          checkoutFailureCategory: "gateway_parameters_rejected",
        } });
      if (submissions.length === 3) {
        recovery = "ready";
        return route.fulfill({ status: 504, headers, json: {} });
      }
      if (submissions.length === 4) {
        newTranId = "b".repeat(30);
        return route.fulfill({ status: 201, headers, json: {
          state: "pending", tranId: newTranId, checkoutUrl,
        } });
      }
      return route.fulfill({ status: 201, headers, json: { state: "pending", tranId, checkoutUrl } });
    }
    if (url.endsWith("/checkout")) {
      lookups.push(req.headers()["idempotency-key"]);
      if (recovery === "missing") return route.fulfill({ status: 404, headers, json: {} });
      if (recovery === "ready") return route.fulfill({ headers, json: {
        state: "pending", tranId: newTranId ?? tranId, checkoutUrl,
      } });
      if (recovery === "review") return route.fulfill({ headers, json: {
        state: "review", tranId, amountMinor: 15000,
      } });
      return route.fulfill({ status: 202, headers, json: { code: recovery } });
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
  history = "empty";
  await button("Retry").click();
  await page.getByText("No funding attempts yet").waitFor();
  history = "normal";
  await button("Refresh").click();
  await page.getByText(tranId).waitFor();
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
  await button("Check again").waitFor();
  const saved = () => page.evaluate(() => Object.entries(globalThis.localStorage)
    .find(([key]) => key.startsWith("risklife.funding."))?.[1]);
  const original = await saved();
  assert.equal(JSON.parse(original).activeKey, submissions[0].key);
  assert.doesNotMatch(original, /Fixture|01712345678|sandbox.sslcommerz/);
  assert.deepEqual(submissions[0].body, {
    amount: "125.05", currency: "BDT", phone: "01712345678", name: "Fixture Member",
  });
  await page.reload();
  await page.getByText(/No reservation was found/).waitFor();
  assert.equal(await amount.inputValue(), "125.05");
  assert.equal(lookups.at(-1), submissions[0].key);
  await submit.click();
  await page.getByRole("region", { name: "Checkout summary" })
    .getByText(/SSLCommerz rejected a checkout field.*No payment was confirmed/).waitFor();
  assert.equal(submissions.length, 2);
  assert.equal(submissions[1].key, submissions[0].key);
  assert.deepEqual(submissions[1].body, submissions[0].body);
  await button("Start another attempt").waitFor();
  await button("Start another attempt").click();
  await submit.waitFor();
  const afterNewAttempt = JSON.parse(await saved());
  assert.equal(afterNewAttempt.operations.length, 1);
  assert.equal(afterNewAttempt.operations[0].key, submissions[0].key);
  await amount.fill("150");
  await page.getByLabel("Mobile number").fill("01812345678");
  await page.getByLabel("Full name").fill("Updated Receipt Name");
  await submit.click();
  await button("Check again").waitFor();
  assert.equal(submissions.length, 3);
  assert.notEqual(submissions[2].key, submissions[0].key);
  assert.deepEqual(submissions[2].body, {
    amount: "150.00", currency: "BDT", phone: "01812345678", name: "Updated Receipt Name",
  });
  assert.equal(JSON.parse(await saved()).operations.length, 2);
  await button("Start a separate payment").click();
  await page.getByText(/previous attempt remains saved and may still complete/).waitFor();
  await button("Keep checking previous attempt").click();
  assert.equal(submissions.length, 3);
  await button("Check again").click();
  await button("Resume checkout").waitFor();
  await button("Start a separate payment").click();
  await button("Continue with a separate payment").click();
  assert.equal(JSON.parse(await saved()).operations.length, 2);
  await page.getByText("Saved payment attempts").click();
  await page.locator("details").getByRole("listitem").filter({ hasText: "BDT 150.00" })
    .getByRole("button", { name: "Recover attempt" }).click();
  await button("Resume checkout").waitFor();
  await button("Resume checkout").click();
  await page.waitForURL(checkoutUrl);
  recovery = "CHECKOUT_UNCONFIRMED";
  assert(submissions[0].key);
  assert.deepEqual(submissions[0], submissions[1]);
  assert.equal(submissions[0].body.amount, "125.05");
  for (const [outcome, text] of [["cancel", /Cancellation reported/], ["fail", /Failure reported/],
    ["success", /Awaiting verification/]]) {
    await page.goto(origin + "/funding?outcome=" + outcome + "&tranId=" + tranId);
    await page.getByText(text).waitFor();
    await page.getByText(/Returned checkout.*pending/).waitFor();
    await page.getByRole("region", { name: "Checkout summary" })
      .locator("p[role=alert]").filter({ hasText: "Checkout could not be confirmed" }).waitFor();
    await button("Check again").waitFor();
    assert.equal(JSON.parse(await saved()).activeKey, submissions[2].key);
    assert.equal(await page.getByText(/payment successful/i).count(), 0);
  }
  await page.getByText("Saved payment attempts").click();
  await button("Recover attempt").click();
  await page.getByRole("region", { name: "Checkout summary" })
    .locator("p[role=alert]").filter({ hasText: "Checkout could not be confirmed" }).waitFor();
  assert.equal(lookups.at(-1), submissions[0].key);
  await button("Recover attempt").click();
  await page.getByRole("region", { name: "Checkout summary" })
    .locator("p[role=alert]").filter({ hasText: "Checkout could not be confirmed" }).waitFor();
  assert.equal(lookups.at(-1), submissions[2].key);
  recovery = "ready";
  await button("Check again").click();
  await button("Resume checkout").waitFor({ timeout: 10000 });
  assert.equal(new globalThis.URL(page.url()).pathname, "/funding");
  recovery = "CHECKOUT_EXPIRED";
  await button("Resume checkout").click();
  await page.getByText(/link has expired/).first().waitFor();
  assert.equal(submissions.length, 3);
  assert.equal(lookups.at(-1), submissions[2].key);
  payment = "review";
  ownerCheckCode = "pending";
  recovery = "review";
  await page.goto(origin + "/funding");
  const ownerHistory = page.locator("section[aria-labelledby=history]");
  const checkoutSummary = page.getByRole("region", { name: "Checkout summary" });
  await ownerHistory.getByText("Awaiting verification", { exact: true }).waitFor();
  await checkoutSummary.getByText(/previous payment is awaiting verification/i).waitFor();
  assert.equal(await ownerHistory.getByText(/gateway_ambiguous_transaction|ambiguous transaction/i).count(), 0);
  assert.equal(await ownerHistory.getByRole("button", { name: "Make Another Payment" }).count(), 1);
  await page.reload();
  await checkoutSummary.getByText(/previous payment is awaiting verification/i).waitFor();
  await ownerHistory.getByText(tranId).waitFor();
  assert.equal(await checkoutSummary.locator("[role=alert]").count(), 0);
  assert.equal(await checkoutSummary.getByRole("button", { name: "Make Another Payment" }).count(), 1);
  const previousKeys = JSON.parse(await saved()).operations.map((operation) => operation.key);
  await ownerHistory.getByRole("button", { name: "Make Another Payment" }).click();
  await page.getByText(/previous attempt remains saved and may still complete/).waitFor();
  await button("Continue with a separate payment").click();
  assert.equal(JSON.parse(await saved()).operations.length, previousKeys.length);
  await submit.click();
  await button("Opening checkout…").waitFor();
  await page.waitForURL(checkoutUrl);
  assert.equal(submissions.length, 4);
  assert.notEqual(newTranId, tranId);
  assert.notEqual(submissions[3].key, previousKeys[0]);
  assert.notEqual(submissions[3].key, previousKeys[1]);

  recovery = "ready";
  await page.goto(origin + "/funding");
  await button("Resume checkout").waitFor();
  const separateOperations = JSON.parse(await saved());
  assert.equal(separateOperations.operations.length, previousKeys.length + 1);
  assert(previousKeys.every((key) => separateOperations.operations.some((operation) => operation.key === key)));
  assert.equal(separateOperations.activeKey, submissions[3].key);
  await ownerHistory.getByText("Awaiting verification", { exact: true }).waitFor();
  await ownerHistory.getByText(tranId).waitFor();
  await button("Next").click();
  await ownerHistory.getByText(newTranId, { exact: true }).waitFor();
  await ownerHistory.getByText("Pending", { exact: true }).waitFor();
  await button("Previous").click();
  await ownerHistory.getByRole("button", { name: "Check payment" }).click();
  await page.getByText("Payment is still pending.", { exact: true }).waitFor();
  await page.waitForFunction(() => [...globalThis.document.querySelectorAll("button")]
    .some((button) => button.textContent?.trim() === "Check payment" && !button.disabled));
  assert.equal(payment, "pending");
  await button("Check payment").click();
  await page.getByText("Payment is still pending.", { exact: true }).waitFor();
  await page.waitForFunction(() => [...globalThis.document.querySelectorAll("button")]
    .some((button) => button.textContent?.trim() === "Check payment" && !button.disabled));
  ownerCheckCode = "failed";
  await button("Check payment").click();
  await page.getByText("Gateway confirms payment failed.", { exact: true }).waitFor();
  assert.equal(checks, 3);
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
  assert.equal(await page.getByText("Unresolved payments").count(), 0);
  role = "admin";
  payment = "review";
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
  await page.getByText("No unresolved payments").waitFor();
  await page.getByText("Sandbox total · BDT 10.50").waitFor();
  await page.reload();
  await page.locator("section[aria-labelledby=history]").getByText("Verified", { exact: true }).waitFor();
  directorySize = 12;
  await page.goto(origin + "/dashboard");
  const card = page.getByRole("link", { name: /Verified funding.*View directory/i });
  await card.waitFor();
  assert.match(await card.innerText(), /126\.00/);
  assert.match(await card.innerText(), /3\s*Unique contributors/);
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
  assert.equal(submissions.length, 4);
  profile.name = "Fixture Member";
  profile.email = "fixture@example.invalid";
  profile.phoneNumber = "01712345678";
  recovery = "ready";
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
  await intentPage.getByLabel("Amount (BDT)").fill("500");
  await intentPage.getByRole("button", { name: "Proceed to Payment" }).click();
  await intentPage.waitForURL(checkoutUrl);
  const originalIntent = submissions.at(-1);
  const secondIntentButton = (name) => secondIntentPage.getByRole("button", { name, exact: true });
  await secondIntentButton("Resume checkout").waitFor();
  await secondIntentButton("Resume checkout").click();
  await secondIntentPage.waitForURL(checkoutUrl);
  assert(lookups.includes(originalIntent.key));
  await intentPage.goto(origin + "/funding");
  const intentButton = (name) => intentPage.getByRole("button", { name, exact: true });
  await intentButton("Resume checkout").waitFor();
  await intentButton("Start a separate payment").click();
  await intentButton("Continue with a separate payment").click();
  await intentButton("Proceed to Payment").click();
  await intentPage.waitForURL(checkoutUrl);
  const separateIntent = submissions.at(-1);
  assert.notEqual(separateIntent.key, originalIntent.key);
  assert.deepEqual(separateIntent.body, originalIntent.body);
  const completedSubmissions = submissions.length;
  await page.addInitScript(() => Object.defineProperty(globalThis, "localStorage", {
    get() { throw new globalThis.DOMException("Storage denied", "SecurityError"); },
  }));
  await page.reload();
  await page.getByText(/Secure payment-attempt storage is unavailable/).waitFor();
  assert.equal(submissions.length, completedSubmissions);
});
