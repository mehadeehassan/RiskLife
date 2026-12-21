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
  const server = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/api/auth/token") return res.end(JSON.stringify({ token: "fixture" }));
    if (req.url === "/api/auth/me") return res.end(JSON.stringify({
      id: "fixture", role: "donor", status: "active", name: "Fixture", email: "fixture@example.invalid",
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
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = req.url();
    if (url === checkoutUrl) return route.fulfill({ body: "Intercepted hosted checkout" });
    if (url.startsWith(origin + "/")) return route.continue();
    if (!url.startsWith(api + "/funding")) return route.abort();
    const headers = { "Access-Control-Allow-Origin": origin };
    if (req.method() === "POST") {
      submissions.push({ key: req.headers()["idempotency-key"], body: req.postDataJSON() });
      if (submissions.length === 1) return route.fulfill({ status: 504, headers, json: {} });
      return route.fulfill({ status: 201, headers, json: { state: "pending", tranId, checkoutUrl } });
    }
    return route.fulfill({ headers, json: {
      items: [{ tranId, state: "pending", amountMinor: 1050, createdAt: "2026-01-01T12:00:00Z" }],
      total: 1, pageSize: 10,
    } });
  });
  await page.goto(origin + "/funding");
  await page.waitForURL((url) => url.pathname === "/login" && url.searchParams.get("next") === "/funding");
  await page.context().addCookies([{ name: "better-auth.session_token", value: "fixture", url: origin }]);
  await page.goto(origin + "/funding");
  await page.getByText(tranId).waitFor();
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), String(width));
  }
  const amount = page.getByLabel("Amount (BDT)");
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
  await page.getByText(/Checkout could not be confirmed/).waitFor();
  await submit.click();
  await page.waitForURL(checkoutUrl);
  assert.equal(submissions.length, 2);
  assert(submissions[0].key);
  assert.deepEqual(submissions[0], submissions[1]);
  assert.equal(submissions[0].body.amount, "125.05");
  for (const [outcome, text] of [["cancel", /Checkout was canceled/], ["fail", /reported a failure/],
    ["success", /awaiting verification/]]) {
    await page.goto(origin + "/funding?outcome=" + outcome + "&tranId=" + tranId);
    await page.getByText(text).waitFor();
    await page.getByText(/Returned checkout.*pending/).waitFor();
    assert.equal(await page.getByText(/payment successful/i).count(), 0);
  }
});
