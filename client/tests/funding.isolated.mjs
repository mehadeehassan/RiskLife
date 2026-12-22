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
const checkoutUrl = "https://sandbox.sslcommerz.com/gwprocess/v4/pay.php?fixture=1";

test("isolated funding UI guards, form, retries, checkout navigation and unverified returns", { timeout: 45000 }, async (t) => {
  let role = "donor";
  const server = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/api/auth/token") return res.end(JSON.stringify({ token: "fixture" }));
    if (req.url === "/api/auth/me") return res.end(JSON.stringify({
      id: "fixture", role, status: "active", name: "Fixture", email: "fixture@example.invalid",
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
  let recovery = "missing";
  let history = "normal";
  let payment = "pending";
  let reads = 0;
  let checks = 0;
  const firstRead = Promise.withResolvers();
  const firstSubmit = Promise.withResolvers();
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = req.url();
    if (url === checkoutUrl) return route.fulfill({ body: "Intercepted hosted checkout" });
    if (url.startsWith(origin + "/")) return route.continue();
    if (!url.startsWith(api + "/funding")) return route.abort();
    const headers = { "Access-Control-Allow-Origin": origin };
    if (url.startsWith(api + "/funding/reconciliation")) {
      assert.equal(role, "admin");
      if (req.method() === "POST") {
        assert(url.endsWith("/" + tranId));
        payment = "paid";
        return route.fulfill({ headers, json: { checked: true } });
      }
      const items = payment === "paid" ? [] : [{
        tranId, payerName: "Historical contributor", state: "pending", amountMinor: 1050,
        createdAt: "2026-01-01T12:00:00Z", lastCheckedAt: "2026-01-02T12:00:00Z",
        reconciliationAction: "retry", reconciliationIssue: "gateway_unavailable",
      }];
      return route.fulfill({ headers, json: { items, pageSize: 10, total: items.length, environment: "sandbox" } });
    }
    if (url.endsWith("/" + tranId + "/reconcile")) {
      checks++;
      assert.equal(req.method(), "POST");
      return route.fulfill({ headers, json: { checked: true } });
    }
    if (url.endsWith("/" + tranId)) {
      reads++;
      return route.fulfill({ headers, json: { tranId, state: payment, amountMinor: 1050 } });
    }
    if (url.startsWith(api + "/funding?")) {
      const items = payment === "paid" ? [{ payerName: "Fixture", amountMinor: 1050, paidAt: "2026-12-22T00:00:00Z" }] : [];
      return route.fulfill({ headers, json: { items, pageSize: 10, total: items.length,
        environment: "sandbox", totalPaidMinor: items.length * 1050 } });
    }
    if (req.method() === "POST") {
      submissions.push({ key: req.headers()["idempotency-key"], body: req.postDataJSON() });
      if (submissions.length === 1) {
        await firstSubmit.promise;
        return route.fulfill({ status: 504, headers, json: {} });
      }
      if (submissions.length === 2)
        return route.fulfill({ status: 422, headers, json: { code: "CHECKOUT_REJECTED", state: "pending" } });
      return route.fulfill({ status: 201, headers, json: { state: "pending", tranId, checkoutUrl } });
    }
    if (url.endsWith("/checkout")) {
      lookups.push(req.headers()["idempotency-key"]);
      if (recovery === "missing") return route.fulfill({ status: 404, headers, json: {} });
      if (recovery === "ready") return route.fulfill({ headers, json: { state: "pending", tranId, checkoutUrl } });
      return route.fulfill({ status: 202, headers, json: { code: recovery } });
    }
    await firstRead.promise;
    if (history === "error") return route.fulfill({ status: 503, headers, json: {} });
    const second = url.includes("page=2");
    const states = history === "empty" ? [] : second ? ["paid"] : [payment, "failed", "canceled"];
    return route.fulfill({ headers, json: {
      items: states.map((state, i) => ({
        tranId: i === 0 ? tranId : String(i).repeat(30), state, amountMinor: 1050, createdAt: "2026-01-01T12:00:00Z",
      })),
      environment: "sandbox", total: states.length ? 4 : 0, pageSize: 3,
    } });
  });
  await page.goto(origin + "/funding");
  await page.waitForURL((url) => url.pathname === "/login" && url.searchParams.get("next") === "/funding");
  await page.context().addCookies([{ name: "better-auth.session_token", value: "fixture", url: origin }]);
  await page.goto(origin + "/funding");
  await page.getByText("Loading funding history…").waitFor({ state: "attached" });
  firstRead.resolve();
  await page.getByText(tranId).waitFor();
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.getByText("Support RiskLife").waitFor();
  await page.getByText("Cancelled", { exact: true }).waitFor();
  await page.getByText("Failed", { exact: true }).waitFor();
  await button("Next").click();
  await page.getByText("Verified", { exact: true }).waitFor();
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
  await button("৳500").press("Enter");
  assert.equal(await amount.inputValue(), "500");
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert(await amount.isVisible());
    assert(await button("Continue to SSLCommerz").isVisible());
    assert(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), String(width));
  }
  const submit = page.getByRole("button", { name: "Continue to SSLCommerz" });
  await amount.fill("9");
  await page.getByLabel("Mobile number").fill("01712345678");
  await page.getByLabel("Billing address").fill("Fixture Road");
  await page.getByLabel("City", { exact: true }).fill("Dhaka");
  await page.getByLabel("Postcode").fill("1205");
  await submit.click();
  await page.getByText(/Enter BDT 10/).waitFor();
  assert.equal(submissions.length, 0);
  await amount.fill("125.05");
  await page.getByText("BDT 125.05").waitFor();
  await submit.click();
  await button("Opening checkout…").waitFor();
  assert(await button("Opening checkout…").isDisabled());
  firstSubmit.resolve();
  await button("Check again").waitFor();
  const saved = () => page.evaluate(() => Object.entries(globalThis.sessionStorage)
    .find(([key]) => key.startsWith("risklife.funding."))?.[1]);
  const original = await saved();
  assert.equal(JSON.parse(original).key, submissions[0].key);
  assert.doesNotMatch(original, /Fixture|01712345678|Dhaka|1205|sandbox.sslcommerz/);
  await page.reload();
  await page.getByText(/No reservation found/).waitFor();
  assert.equal(await amount.inputValue(), "125.05");
  assert.equal(lookups.at(-1), submissions[0].key);
  await page.getByLabel("Mobile number").fill("01712345678");
  await page.getByLabel("Billing address").fill("Fixture Road");
  await page.getByLabel("City", { exact: true }).fill("Dhaka");
  await page.getByLabel("Postcode").fill("1205");
  await amount.fill("150");
  await submit.click();
  await page.getByText(/Use the same amount/).waitFor();
  assert.equal(submissions.length, 1);
  await amount.fill("125.05");
  await submit.click();
  await button("Start another attempt").waitFor();
  assert.equal(await saved(), original);
  await button("Start another attempt").click();
  await submit.waitFor();
  assert.equal(await saved(), undefined);
  await submit.click();
  await page.waitForURL(checkoutUrl);
  assert.equal(submissions.length, 3);
  assert.notEqual(submissions[2].key, submissions[0].key);
  recovery = "CHECKOUT_UNCONFIRMED";
  assert(submissions[0].key);
  assert.deepEqual(submissions[0], submissions[1]);
  assert.equal(submissions[0].body.amount, "125.05");
  for (const [outcome, text] of [["cancel", /Checkout was canceled/], ["fail", /reported a failure/],
    ["success", /Awaiting verification/]]) {
    await page.goto(origin + "/funding?outcome=" + outcome + "&tranId=" + tranId);
    await page.getByText(text).waitFor();
    await page.getByText(/Returned checkout.*pending/).waitFor();
    await page.getByText(/Checkout could not be confirmed/).waitFor();
    await button("Check again").waitFor();
    assert.equal(JSON.parse(await saved()).key, submissions[2].key);
    assert.equal(await page.getByText(/payment successful/i).count(), 0);
  }
  recovery = "ready";
  await button("Check again").click();
  await button("Resume checkout").waitFor({ timeout: 10000 });
  assert.equal(new globalThis.URL(page.url()).pathname, "/funding");
  recovery = "CHECKOUT_EXPIRED";
  await button("Resume checkout").click();
  await page.getByText(/link has expired/).first().waitFor();
  assert.equal(submissions.length, 3);
  assert.equal(lookups.at(-1), submissions[2].key);
  await button("Check payment").click();
  await page.getByText("Payment status refreshed.").waitFor();
  assert.equal(checks, 1);
  payment = "paid";
  await page.getByText("Payment verified", { exact: true }).waitFor();
  await page.getByText("Sandbox total · BDT 10.50").waitFor();
  await page.getByText("Verified", { exact: true }).waitFor();
  await page.getByRole("table", { name: "Verified contributions in BDT" }).waitFor();
  assert.equal(await page.getByText("Funding payment confirmed.").count(), 1);
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), String(width));
  }
  const terminalReads = reads;
  await delay(4300);
  assert.equal(reads, terminalReads);
  for (const [state, message] of [["risk_hold", "Additional verification required"],
    ["canceled", "Checkout was canceled"], ["failed", "Checkout reported a failure"]]) {
    payment = state;
    await page.reload();
    await page.getByText(message, { exact: true }).waitFor();
    assert.equal(await page.getByText("Payment verified").count(), 0);
  }
  assert.equal(await button("Recheck").count(), 0);
  role = "volunteer";
  await page.goto(origin + "/funding");
  await page.getByText("Verified community funding").waitFor();
  assert.equal(await page.getByText("Unresolved payments").count(), 0);
  role = "admin";
  payment = "pending";
  await page.reload();
  await page.getByText("Historical contributor").waitFor();
  await page.getByText(/gateway unavailable/).waitFor();
  await page.setViewportSize({ width: 320, height: 900 });
  assert(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth));
  await button("Recheck").click();
  await page.getByText("No unresolved payments").waitFor();
  await page.getByText("Sandbox total · BDT 10.50").waitFor();
  await page.reload();
  await page.getByText("Verified", { exact: true }).waitFor();
  await page.addInitScript(() => Object.defineProperty(globalThis, "sessionStorage", {
    get() { throw new globalThis.DOMException("Storage denied", "SecurityError"); },
  }));
  await page.reload();
  await page.getByText(/Secure tab storage is unavailable/).waitFor();
  assert.equal(submissions.length, 3);
});
