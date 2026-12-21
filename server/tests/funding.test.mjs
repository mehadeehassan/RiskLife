/* global Response */
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { ObjectId } from "mongodb";
import express from "express";
import { readFundingEnv } from "../src/config/env.ts";
import { ensureFundingIndexes, fundingRouter } from "../src/modules/funding/funding.ts";
import { parseAmount } from "../src/modules/funding/checkout.ts";

const env = {
  SSLCOMMERZ_STORE_ID: "fixture-store", SSLCOMMERZ_STORE_PASSWORD: "fixture-only",
  BETTER_AUTH_URL: "http://localhost:4000",
};
const settings = readFundingEnv(env);
const input = {
  amount: "100.05", currency: "BDT", phone: "01712345678",
  address: "Fixture Road", city: "Dhaka", postcode: "1205",
};
const gateway = {
  status: "SUCCESS", sessionkey: "private-session",
  GatewayPageURL: "https://sandbox.sslcommerz.com/gwprocess/v4/pay.php?fixture=1",
};

async function fixture(t, send = async () => Response.json(gateway), config = settings) {
  const rows = [];
  const calls = [];
  const indexes = [];
  const match = (row, query) => Object.entries(query).every(([key, value]) =>
    value instanceof ObjectId ? value.equals(row[key]) : row[key] === value);
  const collection = {
    createIndexes(specs) { indexes.push(...specs); },
    insertOne(row) {
      if (rows.some((r) => match(r, { payerId: row.payerId, idempotencyKey: row.idempotencyKey })))
        throw Object.assign(new Error("duplicate"), { code: 11000 });
      rows.push({ ...row });
    },
    findOne(query) { return rows.find((row) => match(row, query)); },
    updateOne(query, update) {
      const row = this.findOne(query);
      assert(row);
      Object.assign(row, update.$set);
      return { matchedCount: 1 };
    },
    countDocuments(query) { return rows.filter((row) => match(row, query)).length; },
    find(query) {
      let list = rows.filter((row) => match(row, query));
      return {
        sort() { return this; },
        skip(n) { list = list.slice(n); return this; },
        limit(n) { list = list.slice(0, n); return this; },
        toArray() { return list; },
      };
    },
  };
  const db = { collection(name) { assert.equal(name, "funding"); return collection; } };
  await ensureFundingIndexes(db);
  const actors = Object.fromEntries(["donor", "volunteer", "admin"].map((role) => [role, {
    id: new ObjectId().toString(), role, status: "active", name: "Fixture", email: "payer@example.invalid",
  }]));
  const guard = (req, res, next) => {
    req.actor = actors[req.get("Authorization")];
    if (!req.actor) return res.sendStatus(401);
    next();
  };
  const app = express();
  app.use("/funding", fundingRouter(db, guard, config, "http://localhost:3000", (...args) => {
    calls.push(args);
    return send(...args);
  }));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/funding";
  const post = (body = input, role = "donor", key = "fixture-operation-01") => globalThis.fetch(base, {
    method: "POST", headers: { authorization: role, "content-type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify(body),
  });
  const get = (path, role = "donor") => globalThis.fetch(base + path, { headers: { authorization: role } });
  const restore = (role = "donor", key = "fixture-operation-01") =>
    globalThis.fetch(base + "/checkout", { headers: { authorization: role, "Idempotency-Key": key } });
  return { rows, calls, actors, post, get, indexes, base, restore };
}

test("BDT decimal boundaries and sandbox-only configuration", () => {
  for (const value of [0, 10, "9.99", "01", "1e2", "500000.01", "10.001", "-10", "1,000", null])
    assert.equal(parseAmount(value), null);
  assert.equal(parseAmount("10"), 1000);
  assert.equal(parseAmount("500000.00"), 50000000);
  assert.equal(parseAmount("10.1"), 1010);
  assert.equal(readFundingEnv({}), null);
  assert.throws(() => readFundingEnv({ ...env, SSLCOMMERZ_IS_LIVE: "true" }));
  assert.throws(() => readFundingEnv({ ...env, SSLCOMMERZ_STORE_PASSWORD: "" }));
  assert.throws(() => readFundingEnv({ ...env, NODE_ENV: "production" }));
});

test("unauthorized, blocked, malformed, cross-payer and status inputs fail before reservation", async (t) => {
  const { post, get, actors, rows, calls } = await fixture(t);
  assert.equal((await post(input, "")).status, 401);
  assert.equal((await get("/my", "")).status, 401);
  assert.equal((await get("/fake", "")).status, 401);
  actors.admin.status = "blocked";
  assert.equal((await post(input, "admin")).status, 403);
  assert.equal((await post(input, "donor", "short")).status, 400);
  for (const patch of [{ currency: "USD" }, { amount: "1" }, { phone: "invalid" }, { city: "" },
    { postcode: "123" }, { address: {} }, { payerId: actors.admin.id }, { status: "paid" }, { state: "paid" }])
    assert.equal((await post({ ...input, ...patch })).status, 422);
  assert.equal(rows.length + calls.length, 0);
  const disabled = await fixture(t, undefined, null);
  assert.equal((await disabled.post()).status, 503);
  assert.equal(disabled.rows.length, 0);
});

test("hosted checkout binds payer, reserves once and never leaks merchant or session fields", async (t) => {
  const { post, get, rows, calls, actors, indexes } = await fixture(t);
  assert.deepEqual(indexes.filter((i) => i.unique).map((i) => i.key), [{ tranId: 1 }, { payerId: 1, idempotencyKey: 1 }]);
  const response = await post();
  assert.equal(response.status, 201);
  const data = await response.json();
  assert.equal(data.checkoutUrl, gateway.GatewayPageURL);
  assert.equal(data.state, "pending");
  assert.equal(data.amountMinor, 10005);
  assert.equal(rows[0].sessionKey, gateway.sessionkey);
  assert(rows[0].payerId.equals(actors.donor.id));
  assert.equal(rows[0].address, undefined);
  const [url, options] = calls[0];
  assert.equal(url, "https://sandbox.sslcommerz.com/gwprocess/v4/api.php");
  assert.equal(options.method, "POST");
  assert.equal(options.redirect, "error");
  assert(options.signal);
  const form = Object.fromEntries(options.body);
  assert.equal(form.total_amount, "100.05");
  assert.equal(form.tran_id, data.tranId);
  assert.equal(form.cus_email, actors.donor.email);
  assert.equal(form.store_passwd, settings.password);
  assert.equal(form.shipping_method, "NO");
  for (const outcome of ["success", "fail", "cancel"])
    assert.equal(form[outcome + "_url"], settings.callbackBase + "/" + outcome);
  const history = await (await get("/my?pageSize=1")).json();
  assert.equal(history.total, 1);
  const detail = await (await get("/" + data.tranId)).json();
  assert.deepEqual(history.items, [detail]);
  assert.doesNotMatch(JSON.stringify([history, data]), /fixture-only|fixture-store|private-session|payerId|requestFingerprint|idempotencyKey/);
  assert.equal(detail.checkoutUrl, undefined);
  assert.equal((await get("/" + data.tranId, "admin")).status, 404);
  assert.equal((await get("/my?payerId=1")).status, 400);
  assert.equal((await (await get("/my", "volunteer")).json()).total, 0);
  assert.equal((await post(input, "volunteer")).status, 201);
  assert.equal((await post(input, "admin")).status, 201);
  assert.equal((await (await get("/my")).json()).total, 1);
});

test("concurrent retries share one checkout and changed payloads conflict", async (t) => {
  const gate = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const { post, rows, calls } = await fixture(t, async () => {
    entered.resolve();
    await gate.promise;
    return Response.json(gateway);
  });
  const first = post();
  await entered.promise;
  try {
    const duplicates = await Promise.all([post(), post()]);
    assert.deepEqual(duplicates.map((r) => r.status), [202, 202]);
  } finally { gate.resolve(); }
  const original = await (await first).json();
  const retry = await post();
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), original);
  assert.equal((await post({ ...input, amount: "101" })).status, 409);
  assert.equal((await post({ ...input, city: "Khulna" })).status, 409);
  assert.equal(calls.length, 1);
  assert.equal(rows.length, 1);
});

test("timeout, bad hosts and failed gateway responses never credit or reinitiate", async (t) => {
  for (const [send, status] of [
    [() => { throw Object.assign(new Error("private"), { name: "TimeoutError" }); }, 504],
    [() => new Response("private", { status: 500 }), 502],
    [() => Response.json({ ...gateway, status: "FAILED", failedreason: "private" }), 502],
    [() => Response.json({ status: "FAILED" }), 502],
    [() => Response.json({ ...gateway, GatewayPageURL: "https://sandbox.sslcommerz.com.invalid/" }), 502],
    [() => Response.json({ ...gateway, sessionkey: null }), 502],
  ]) {
    const { post, calls, rows } = await fixture(t, send);
    const response = await post();
    assert.equal(response.status, status);
    assert.doesNotMatch(await response.text(), /private/);
    assert.equal((await post()).status, 202);
    assert.equal(calls.length, 1);
    assert.equal(rows[0].state, "pending");
    assert.equal(rows[0].paidAt, undefined);
  }
});

test("browser returns are fixed redirects only, including forged success, failure and cancellation", async (t) => {
  const { base, post, rows } = await fixture(t);
  const { tranId } = await (await post()).json();
  for (const outcome of ["success", "fail", "cancel"]) {
    const response = await globalThis.fetch(base + "/return/" + outcome, {
      method: "POST", redirect: "manual",
      body: new globalThis.URLSearchParams({ tran_id: tranId, status: "VALID", next: "https://example.invalid" }),
    });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "http://localhost:3000/funding?outcome=" + outcome + "&tranId=" + tranId);
    assert.equal(rows[0].state, "pending");
  }
});

test("only the owner can recover the original session and expired URLs never reopen", async (t) => {
  const { restore, post, rows, calls } = await fixture(t);
  assert.equal((await restore("")).status, 401);
  assert.equal((await restore("admin", "short")).status, 400);
  const first = await (await post()).json();
  assert.equal((await restore("volunteer")).status, 404);
  assert.deepEqual(await (await restore()).json(), first);
  rows[0].checkoutAt = new Date(Date.now() - 900001);
  for (const response of [await post(), await restore()]) {
    assert.equal(response.status, 202);
    const result = await response.json();
    assert.equal(result.code, "CHECKOUT_EXPIRED");
    assert.equal(result.checkoutUrl, undefined);
    assert.equal(result.tranId, first.tranId);
  }
  assert.equal(rows[0].state, "pending");
  assert.equal(calls.length, 1);
});

test("explicit rejection ends only initiation, retry uses a fresh reference and a single new session", async (t) => {
  let count = 0;
  const { restore, post, rows, calls } = await fixture(t, () => Response.json(
    count++ === 0 ? { status: "FAILED", failedreason: "private", sessionkey: "", GatewayPageURL: "" } : gateway,
  ));
  const first = await post();
  assert.equal(first.status, 422);
  const rejection = await first.json();
  assert.equal(rejection.code, "CHECKOUT_REJECTED");
  assert.equal(rejection.state, "pending");
  assert.doesNotMatch(JSON.stringify(rejection), /private/);
  assert.deepEqual(await (await restore()).json(), rejection);
  assert.deepEqual(await (await post()).json(), rejection);
  assert.equal(calls.length, 1);
  const retry = () => post(input, "donor", "fixture-replacement-01");
  const results = await Promise.all([retry(), retry()]);
  assert.equal(results.filter((response) => response.status === 201).length, 1);
  assert.equal(calls.length, 2);
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].tranId, rows[1].tranId);
  assert.equal(rows[0].checkoutStage, "rejected");
  assert.equal(rows[1].checkoutStage, "ready");
  assert.equal((await retry()).status, 200);
  assert.equal(calls.length, 2);
});

test("ambiguous timeout and legacy pending without session remain frozen across retries", async (t) => {
  const { post, restore, calls, rows } = await fixture(t, () => {
    throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
  });
  assert.equal((await post()).status, 504);
  assert.equal(rows[0].checkoutStage, "unknown");
  const original = rows[0].tranId;
  for (const legacy of [false, true]) {
    if (legacy) delete rows[0].checkoutStage;
    for (const response of await Promise.all([post(), post(), restore()])) {
      const data = await response.json();
      assert.equal(data.tranId, original);
      assert.equal(data.code, "CHECKOUT_UNCONFIRMED");
      assert.equal(data.state, "pending");
      assert.equal(data.checkoutUrl, undefined);
    }
  }
  assert.equal(rows.length, 1);
  assert.equal(calls.length, 1);
});
