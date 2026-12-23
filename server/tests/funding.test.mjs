/* global Response, URLSearchParams, console, process */
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { ObjectId } from "mongodb";
import express from "express";
import { createServerRuntime } from "../src/config/startup.ts";
import { readFundingEnv } from "../src/config/env.ts";
import { MongoRateLimitStore } from "../src/db/shared-state.ts";
import { ensureFundingIndexes, fundingRouter } from "../src/modules/funding/funding.ts";
import { fundingSummary } from "../src/modules/funding/ledger.ts";
import { checkoutInput, parseAmount } from "../src/modules/funding/checkout.ts";

const env = {
  SSLCOMMERZ_STORE_ID: "fixture-store", SSLCOMMERZ_STORE_PASSWORD: "fixture-only",
  BETTER_AUTH_URL: "http://localhost:4000",
};
const settings = readFundingEnv(env);
const input = {
  amount: "100.05", currency: "BDT", phone: "01712345678",
};
const gateway = {
  status: "SUCCESS", sessionkey: "private-session",
  GatewayPageURL: "https://sandbox.sslcommerz.com/gwprocess/v4/pay.php?fixture=1",
};

function rateLimitCollection(rows = new Map()) {
  return {
    async findOneAndUpdate(filter, update, options = {}) {
      const current = rows.get(filter._id);
      if (!current && !options.upsert) return null;

      const before = current ? { ...current } : null;
      const fields = update?.[0]?.$set;
      assert(fields, "rate-limit fixture expects a MongoDB update pipeline");
      const next = current ? { ...current } : { _id: filter._id };
      if (fields.count?.$cond) {
        const expiresAtCondition = fields.expiresAt.$cond;
        const now = expiresAtCondition[0].$or[1].$lte[2];
        const expired = !(current?.expiresAt instanceof Date) || current.expiresAt <= now;
        next.count = expired ? 1 : (current.count ?? 0) + 1;
        next.expiresAt = expired ? expiresAtCondition[1] : current.expiresAt;
      } else if (fields.count?.$max) {
        next.count = Math.max(0, (current?.count ?? 0) - 1);
      } else {
        assert.fail("rate-limit fixture received an unsupported update pipeline");
      }

      rows.set(filter._id, next);
      const value = options.returnDocument === "after" ? { ...next } : before;
      if (options.includeResultMetadata)
        return { value, ok: 1, lastErrorObject: { n: 1, updatedExisting: Boolean(current) } };
      return value;
    },
  };
}

async function fixture(t, send = async () => Response.json(gateway), config = settings) {
  const rows = [];
  const calls = [];
  const indexes = [];
  const rateLimits = rateLimitCollection();
  const match = (row, query) => Object.entries(query).every(([key, value]) => {
    if (key === "$or") return value.some((clause) => match(row, clause));
    if (key === "$and") return value.every((clause) => match(row, clause));
    if (value?.$ne !== undefined) return row[key] !== value.$ne;
    if (Array.isArray(value?.$in)) return value.$in.includes(row[key]);
    if (value?.$exists !== undefined) return Object.hasOwn(row, key) === value.$exists;
    if (value?.$type === "date") return row[key] instanceof Date;
    if (value?.$type === "string") return typeof row[key] === "string";
    if (value instanceof ObjectId) return value.equals(row[key]);
    return row[key] === value;
  });
  const collection = {
    createIndexes(specs) { indexes.push(...specs); },
    insertOne(row) {
      if (rows.some((r) => match(r, { payerId: row.payerId, idempotencyKey: row.idempotencyKey })))
        throw Object.assign(new Error("duplicate"), { code: 11000 });
      rows.push({ ...row });
    },
    findOne(query) { return rows.find((row) => match(row, query)); },
    async updateOne(query, update) {
      if (this.beforeUpdate) await this.beforeUpdate(query, update);
      if (this.failWrite && update.$set.state) {
        this.failWrite = false;
        throw new Error("Simulated storage failure");
      }
      const row = this.findOne(query);
      if (!row) return { matchedCount: 0 };
      for (const key of ["bankTranId", "valId"])
        if (update.$set[key] && rows.some((r) => r !== row && r[key] === update.$set[key]))
          throw Object.assign(new Error("duplicate"), { code: 11000 });
      for (const key of Object.keys(update.$unset ?? {})) delete row[key];
      Object.assign(row, update.$set);
      if (this.afterUpdate) await this.afterUpdate(row, update);
      return { matchedCount: 1 };
    },
    aggregate(pipeline) {
      const list = rows.filter((r) => match(r, pipeline[0].$match));
      const facet = pipeline.at(-1).$facet;
      const [group, summary] = facet?.totals ?? pipeline.slice(1);
      assert.deepEqual(group.$group._id, { $ifNull: ["$payerId", null] });
      assert.equal(group.$group.amount.$sum, "$amountMinor");
      assert.equal(summary.$group.total.$sum, "$payments");
      assert.deepEqual(summary.$group.uniqueContributors.$sum.$cond, [{ $ne: ["$_id", null] }, 1, 0]);
      const totals = list.length ? [{
        total: list.length, totalPaidMinor: list.reduce((sum, r) => sum + r.amountMinor, 0),
        uniqueContributors: new Set(list.filter((r) => r.payerId).map((r) => String(r.payerId))).size,
      }] : [];
      if (!facet) return { toArray: async () => totals };
      assert.deepEqual(pipeline[1].$sort, { paidAt: -1, tranId: -1 });
      list.sort((a, b) => b.paidAt - a.paidAt || b.tranId.localeCompare(a.tranId));
      const skip = facet.items[0].$skip;
      return { toArray: async () => [{
        totals, recent: list.slice(0, facet.recent[0].$limit), items: list.slice(skip, skip + facet.items[1].$limit),
      }] };
    },
    countDocuments(query) { return rows.filter((row) => match(row, query)).length; },
    find(query) {
      let list = rows.filter((row) => match(row, query));
      return {
        sort(specification) {
          const fields = Object.entries(specification);
          list.sort((left, right) => {
            for (const [field, direction] of fields) {
              const a = left[field];
              const b = right[field];
              const order = a instanceof Date && b instanceof Date
                ? a.getTime() - b.getTime()
                : a instanceof ObjectId && b instanceof ObjectId
                  ? a.toString().localeCompare(b.toString())
                  : String(a ?? "").localeCompare(String(b ?? ""), undefined, { numeric: true });
              if (order) return order * direction;
            }
            return 0;
          });
          return this;
        },
        skip(n) { list = list.slice(n); return this; },
        limit(n) { list = list.slice(0, n); return this; },
        toArray() { return list; },
      };
    },
  };
  const db = {
    collection(name) {
      if (name === "rateLimits") return rateLimits;
      assert.equal(name, "funding");
      return collection;
    },
  };
  await ensureFundingIndexes(db);
  const actors = Object.fromEntries([["donor", "donor"], ["other-donor", "donor"], ["volunteer", "volunteer"],
    ["admin", "admin"]].map(([key, role]) => [key, {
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
  return { rows, calls, actors, post, get, indexes, base, db, collection };
}

async function retryFixture(t, {
  initialStatus = "PENDING", childResults = [], beforeChildCheckout, failQueries = false,
} = {}) {
  const attempts = new Map();
  let checkoutCount = 0;
  const send = async (url, init) => {
    const target = new globalThis.URL(url);
    if (target.pathname.endsWith("/gwprocess/v4/api.php")) {
      checkoutCount++;
      const form = new URLSearchParams(init.body);
      const tranId = form.get("tran_id");
      const amount = form.get("total_amount");
      const sessionKey = `session-${tranId}`;
      const attempt = {
        tran_id: tranId, sessionkey: sessionKey,
        status: checkoutCount === 1 ? initialStatus : "PENDING",
        amount, currency: "BDT", currency_type: "BDT", currency_amount: amount,
        store_id: settings.storeId, environment: settings.environment, risk_level: "0",
      };
      if (checkoutCount === 1) {
        attempts.set(tranId, attempt);
        if (["VALID", "VALIDATED"].includes(initialStatus)) {
          attempt.val_id = "validation-parent";
          attempt.bank_tran_id = "bank-parent";
        }
        return Response.json({ ...gateway, sessionkey: sessionKey });
      }
      if (beforeChildCheckout) await beforeChildCheckout();
      const result = childResults.shift() ?? "ready";
      if (result === "reject")
        return Response.json({ status: "FAILED", failedreason: "Invalid customer details" });
      attempts.set(tranId, attempt);
      return Response.json({
        status: "SUCCESS", sessionkey: sessionKey, GatewayPageURL: gateway.GatewayPageURL,
      });
    }
    if (failQueries) throw Object.assign(new Error("private fixture"), { name: "TimeoutError" });
    if (target.pathname.endsWith("/merchantTransIDvalidationAPI.php")) {
      const sessionKey = target.searchParams.get("sessionkey");
      const tranId = target.searchParams.get("tran_id") ??
        [...attempts.values()].find((entry) => entry.sessionkey === sessionKey)?.tran_id;
      const attempt = attempts.get(tranId);
      assert(attempt, "merchant query must resolve a known attempt");
      return Response.json({ APIConnect: "DONE", no_of_trans_found: 1, element: [attempt] });
    }
    assert(target.pathname.endsWith("/validationserverAPI.php"));
    const attempt = [...attempts.values()].find((entry) =>
      entry.val_id === target.searchParams.get("val_id"));
    assert(attempt, "validation must use a known transaction");
    return Response.json(attempt);
  };
  const api = await fixture(t, send);
  const initial = await api.post(input, "donor", "retry-parent-key-01");
  assert.equal(initial.status, 201);
  const parent = api.rows[0];
  const retry = (tranId = parent.tranId, body = { phone: input.phone }, role = "donor") =>
    globalThis.fetch(`${api.base}/${tranId}/retry`, {
      method: "POST",
      headers: { authorization: role, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const ipn = (tranId) => {
    const attempt = attempts.get(tranId);
    assert(attempt);
    return globalThis.fetch(`${api.base}/ipn`, {
      method: "POST",
      body: new URLSearchParams({
        tran_id: tranId, val_id: attempt.val_id, status: attempt.status,
      }),
    });
  };
  return { ...api, attempts, retry, ipn, parent, checkoutCount: () => checkoutCount };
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

test("checkout identity comes from the authenticated actor with only a missing-name fallback", () => {
  const actor = { name: "Verified Profile", email: "payer@example.invalid" };
  assert.deepEqual(checkoutInput(input, actor), {
    amountMinor: 10005, currency: "BDT", phone: "01712345678",
    name: "Verified Profile", email: actor.email,
  });
  assert.equal(checkoutInput({ ...input, payerId: "another-user" }, actor), null);
  assert.equal(checkoutInput({ ...input, email: "attacker@example.invalid" }, actor), null);
  assert.equal(checkoutInput({ ...input, name: "Payment Receipt Name" }, actor)?.name, "Payment Receipt Name");
  assert.equal(checkoutInput({ ...input, name: "" }, actor), null);
  assert.equal(checkoutInput({ ...input, name: "Manual Receipt Name" }, { ...actor, name: "" })?.name,
    "Manual Receipt Name");
  assert.equal(checkoutInput({ ...input, name: "Manual Receipt Name" }, { ...actor, name: "x".repeat(51) })?.name,
    "Manual Receipt Name");
  assert.equal(checkoutInput(input, { ...actor, email: "" }), null);
});

test("unauthorized, blocked, malformed, cross-payer and status inputs fail before reservation", async (t) => {
  const { post, get, actors, rows, calls } = await fixture(t);
  assert.equal((await post(input, "")).status, 401);
  assert.equal((await get("/my", "")).status, 401);
  assert.equal((await get("/fake", "")).status, 401);
  actors.admin.status = "blocked";
  assert.equal((await post(input, "admin")).status, 403);
  assert.equal((await post(input, "donor", "short")).status, 400);
  for (const patch of [{ currency: "USD" }, { amount: "1" }, { phone: "invalid" },
    { city: "Dhaka" }, { address: "Somewhere" }, { postcode: "1205" },
    { payerId: actors.admin.id }, { email: "attacker@example.invalid" },
    { name: "" }, { status: "paid" }, { state: "paid" }])
    assert.equal((await post({ ...input, ...patch })).status, 422);
  assert.equal(rows.length + calls.length, 0);
  const disabled = await fixture(t, undefined, null);
  const unavailable = await disabled.post();
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).checkoutFailureCategory, "gateway_configuration_missing");
  assert.equal(disabled.rows.length, 0);
});

test("hosted checkout binds payer, reserves once and never leaks merchant or session fields", async (t) => {
  const { post, get, rows, calls, actors, indexes } = await fixture(t);
  assert.deepEqual(indexes.filter((i) => i.unique && !i.partialFilterExpression).map((i) => i.key), [{ tranId: 1 }, { payerId: 1, idempotencyKey: 1 }]);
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
  assert.equal(options.headers["content-type"], "application/x-www-form-urlencoded");
  assert.equal(options.redirect, "error");
  assert(options.signal);
  const form = Object.fromEntries(options.body);
  assert.equal(form.total_amount, "100.05");
  assert.equal(form.tran_id, data.tranId);
  assert.equal(form.cus_email, actors.donor.email);
  assert.equal(form.cus_name, actors.donor.name);
  assert.equal(form.cus_phone, "01712345678");
  for (const field of ["cus_add1", "cus_city", "cus_postcode", "cus_country"])
    assert.equal(form[field], "");
  for (const field of ["cus_add2", "cus_state", "cus_fax"])
    assert.equal(field in form, false);
  assert.equal(form.store_passwd, settings.password);
  assert.equal(form.ipn_url, "http://localhost:4000/api/funding/ipn");
  assert.equal(form.shipping_method, "NO");
  for (const outcome of ["success", "fail", "cancel"])
    assert.equal(form[outcome + "_url"], settings.callbackBase + "/" + outcome);
  const history = await (await get("/my?pageSize=1")).json();
  assert.equal(history.total, 1);
  const detail = await (await get("/" + data.tranId)).json();
  assert.deepEqual(history.items, [detail]);
  assert.doesNotMatch(JSON.stringify([history, data]), /fixture-only|fixture-store|private-session|payerId|requestFingerprint|idempotencyKey/);
  assert.equal(detail.checkoutUrl, undefined);
  assert.equal((await get("/" + data.tranId, "admin")).status, 200);
  assert.equal((await get("/my?payerId=1")).status, 400);
  assert.equal((await (await get("/my", "volunteer")).json()).total, 0);
  assert.equal((await post(input, "volunteer")).status, 201);
  assert.equal((await post(input, "admin")).status, 201);
  assert.equal((await (await get("/my")).json()).total, 1);
});

test("donors and volunteers can read only their own receipts while admins can read any authorized receipt", async (t) => {
  const { post, get } = await fixture(t);
  const donor = await (await post(input, "donor", "donor-privacy-key-01")).json();
  const volunteer = await (await post(input, "volunteer", "volunteer-privacy-key")).json();
  assert.equal((await get("/" + donor.tranId, "donor")).status, 200);
  assert.equal((await get("/" + volunteer.tranId, "volunteer")).status, 200);
  assert.equal((await get("/" + volunteer.tranId, "donor")).status, 404);
  assert.equal((await get("/" + donor.tranId, "volunteer")).status, 404);
  for (const tranId of [donor.tranId, volunteer.tranId]) {
    const response = await get("/" + tranId, "admin");
    assert.equal(response.status, 200);
    const receipt = await response.json();
    assert.equal(receipt.tranId, tranId);
    assert.equal(receipt.amountMinor, 10005);
    assert.doesNotMatch(JSON.stringify(receipt), /payerEmail|payerId|sessionKey|checkoutUrl|merchant|bankTranId|valId/i);
  }
});

test("saved checkout recovery route is removed while owner history and receipt reads remain", async (t) => {
  const { post, get } = await fixture(t);
  const receipt = await (await post()).json();
  assert.equal((await get("/checkout")).status, 400);
  assert.equal((await get("/my")).status, 200);
  assert.equal((await get("/" + receipt.tranId)).status, 200);
});

test("live checkout selects the live endpoint and the active live credentials", async (t) => {
  const liveCredentials = {
    SSLCOMMERZ_STORE_ID: "live-fixture-store",
    SSLCOMMERZ_STORE_PASSWORD: "live-fixture-password",
    SSLCOMMERZ_IS_LIVE: "true",
    NODE_ENV: "production",
    BETTER_AUTH_URL: "https://api.example.invalid",
    CLIENT_ORIGIN: "https://client.example.invalid",
  };
  const liveSettings = readFundingEnv(liveCredentials);
  const liveResponse = {
    status: "SUCCESS", sessionkey: "live-fixture-session",
    GatewayPageURL: "https://securepay.sslcommerz.com/gwprocess/v4/pay.php?fixture=1",
  };
  const { post, calls } = await fixture(t, async () => Response.json(liveResponse), liveSettings);
  const response = await post();
  assert.equal(response.status, 201);
  const [url, options] = calls[0];
  assert.equal(url, "https://securepay.sslcommerz.com/gwprocess/v4/api.php");
  const form = Object.fromEntries(options.body);
  assert.equal(form.store_id, liveCredentials.SSLCOMMERZ_STORE_ID);
  assert.equal(form.store_passwd, liveCredentials.SSLCOMMERZ_STORE_PASSWORD);
  assert.equal(form.currency, "BDT");
  assert.equal(form.total_amount, "100.05");
});

test("admin directory exposes other payers' transaction IDs while member projections stay redacted", async (t) => {
  const { post, get, rows } = await fixture(t);
  const donorIds = [];
  const volunteerIds = [];
  for (let index = 0; index < 12; index++) {
    const role = index % 2 === 0 ? "donor" : "volunteer";
    const response = await post(input, role, `directory-attempt-${String(index).padStart(2, "0")}`);
    assert.equal(response.status, 201);
    const row = rows.at(-1);
    row.state = "paid";
    row.verifiedAt = new Date(Date.UTC(2026, 0, index + 1));
    row.paidAt = row.verifiedAt;
    (role === "donor" ? donorIds : volunteerIds).push(row.tranId);
  }

  const adminDirectory = await (await get("/?page=1", "admin")).json();
  const adminSecondPage = await (await get("/?page=2", "admin")).json();
  assert.equal(adminDirectory.items.length, 10);
  assert.equal(adminSecondPage.items.length, 2);
  assert(adminDirectory.recent.some((item) => volunteerIds.includes(item.tranId)));
  assert(adminDirectory.items.some((item) => volunteerIds.includes(item.tranId)));
  assert.deepEqual(Object.keys(adminDirectory.items[0]).sort(),
    ["amountMinor", "paidAt", "payerName", "state", "tranId"].sort());
  assert.deepEqual(Object.keys(adminDirectory.recent[0]).sort(),
    ["amountMinor", "paidAt", "payerName", "state", "tranId"].sort());

  for (const role of ["donor", "volunteer"]) {
    const directory = await (await get("/?page=1", role)).json();
    assert.deepEqual(Object.keys(directory.items[0]).sort(),
      ["amountMinor", "paidAt", "payerName", "state"].sort());
    assert.deepEqual(Object.keys(directory.recent[0]).sort(),
      ["amountMinor", "paidAt", "payerName", "state"].sort());
    assert.doesNotMatch(JSON.stringify(directory), /tranId|sessionKey|payerEmail|phone|billing|gateway|valId/i);
  }

  const otherPayerTranId = volunteerIds.at(-1);
  assert((await get("/" + otherPayerTranId, "admin")).ok);
  assert.equal((await get("/" + otherPayerTranId, "donor")).status, 404);
  assert.equal((await get("/" + donorIds.at(-1), "volunteer")).status, 404);
  const donorHistory = await (await get("/my", "donor")).json();
  const volunteerHistory = await (await get("/my", "volunteer")).json();
  assert(donorIds.every((id) => donorHistory.items.some((item) => item.tranId === id)));
  assert(volunteerIds.every((id) => volunteerHistory.items.some((item) => item.tranId === id)));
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
  assert.equal((await post({ ...input, phone: "01812345678" })).status, 409);
  assert.equal(calls.length, 1);
  assert.equal(rows.length, 1);
});

test("a canceled browser return stays pending; retry child verification credits once", async (t) => {
  const { attempts, base, calls, checkoutCount, get, ipn, parent, retry, rows } = await retryFixture(t);
  const returnResponse = await globalThis.fetch(`${base}/return/cancel`, {
    method: "POST", redirect: "manual",
    body: new URLSearchParams({ tran_id: parent.tranId, status: "CANCELLED" }),
  });
  assert.equal(returnResponse.status, 303);
  assert.equal(parent.state, "pending");
  assert.equal(calls.length, 1, "browser cancel does not reconcile or change the parent");

  const result = await retry(parent.tranId);
  assert.equal(result.status, 201);
  const childReceipt = await result.json();
  const child = rows.find((row) => row.tranId === childReceipt.tranId);
  assert(child);
  assert.equal(child.retryOf, parent.tranId);
  assert.equal(parent.retriedBy, child.tranId);
  assert.equal(parent.state, "pending");
  assert.equal(child.idempotencyKey, `retry:${parent.tranId}:0`);
  assert.equal(child.amountMinor, parent.amountMinor);
  assert.equal(child.payerName, parent.payerName);
  assert.equal(child.payerEmail, "payer@example.invalid");
  assert.equal(checkoutCount(), 2);

  const history = await (await get("/my")).json();
  assert.equal(history.total, 1);
  assert.deepEqual(history.items.map((item) => item.tranId), [child.tranId]);

  const evidence = attempts.get(child.tranId);
  assert(evidence);
  evidence.status = "VALID";
  evidence.val_id = "validation-child";
  evidence.bank_tran_id = "bank-child";
  assert.equal((await ipn(child.tranId)).status, 200);
  assert.equal(child.state, "paid");
  assert.equal((await ipn(child.tranId)).status, 200);
  const ledger = await (await get("/", "admin")).json();
  assert.equal(ledger.total, 1);
  assert.equal(ledger.totalPaidMinor, child.amountMinor);
});

test("owner history hides retried unpaid parents but retains paid and review evidence", async (t) => {
  const api = await retryFixture(t);
  assert.equal((await api.retry()).status, 201);
  const child = api.rows[1];
  const expected = [child.tranId];
  for (const [index, state, hidden] of [
    [1, "pending", true], [2, "canceled", true], [3, "failed", true],
    [4, "paid", false], [5, "risk_hold", false], [6, "review", false],
  ]) {
    const tranId = index.toString(16).padStart(30, "0");
    api.rows.push({
      ...api.parent, tranId, idempotencyKey: "fixture-history-" + index,
      state, retriedBy: child.tranId, createdAt: new Date(Date.UTC(2026, 0, index)),
    });
    if (!hidden) expected.push(tranId);
  }
  const ordinaryFailureId = "a".repeat(30);
  const ordinaryFailure = {
    ...api.parent, tranId: ordinaryFailureId, idempotencyKey: "ordinary-failure",
    state: "failed", createdAt: new Date(Date.UTC(2026, 0, 20)),
  };
  delete ordinaryFailure.retriedBy;
  api.rows.push(ordinaryFailure);
  expected.push(ordinaryFailureId);
  const history = await (await api.get("/my?pageSize=50")).json();
  assert.equal(history.total, expected.length);
  assert.deepEqual(new Set(history.items.map((item) => item.tranId)), new Set(expected));
});

test("paid payments and nonowners cannot start a retry", async (t) => {
  const paid = await retryFixture(t, { initialStatus: "VALID" });
  const response = await paid.retry();
  assert.equal(response.status, 409);
  assert.equal((await response.json()).state, "paid");
  assert.equal(paid.parent.state, "paid");
  assert.equal(paid.checkoutCount(), 1);
  assert.equal(paid.rows.length, 1);

  const other = await retryFixture(t);
  const badBody = await other.retry(other.parent.tranId, { phone: input.phone, amount: "100" });
  assert.equal(badBody.status, 400);
  assert.equal((await other.retry(other.parent.tranId, { phone: input.phone }, "other-donor")).status, 404);
  assert.equal(other.checkoutCount(), 1);
  assert.equal(other.rows.length, 1);
  assert.equal(other.calls.length, 1);
});

test("a rejected parent checkout cannot be retried", async (t) => {
  const { checkoutCount, parent, retry, rows } = await retryFixture(t);
  parent.checkoutStage = "rejected";
  const response = await retry();
  assert.equal(response.status, 409);
  assert.equal(checkoutCount(), 1);
  assert.equal(rows.length, 1);
});

test("review attempts are never retried even when reconciliation reopens pending", async (t) => {
  const { checkoutCount, parent, retry, rows } = await retryFixture(t);
  parent.state = "review";
  parent.reconciliationAction = "review";
  const response = await retry();
  assert.equal(response.status, 409);
  assert.equal((await response.json()).state, "pending");
  assert.equal(parent.state, "pending");
  assert.equal(parent.retriedBy, undefined);
  assert.equal(rows.length, 1);
  assert.equal(checkoutCount(), 1);

  const held = await retryFixture(t);
  held.parent.state = "risk_hold";
  const heldResponse = await held.retry();
  assert.equal(heldResponse.status, 409);
  assert.equal((await heldResponse.json()).state, "risk_hold");
  assert.equal(held.rows.length, 1);
  assert.equal(held.checkoutCount(), 1);
});

test("a parent replaced by a verified descendant cannot be retried again", async (t) => {
  const api = await retryFixture(t);
  assert.equal((await api.retry()).status, 201);
  const child = api.rows[1];
  child.state = "paid";
  child.verifiedAt = new Date();
  const response = await api.retry(api.parent.tranId);
  assert.equal(response.status, 409);
  const result = await response.json();
  assert.equal(result.code, "replaced");
  assert.equal(result.state, "replaced");
  assert.equal(result.replacedBy, child.tranId);
  assert.equal(api.rows.length, 2);
  assert.equal(api.checkoutCount(), 2);
  assert.equal(api.parent.state, "pending");
});

test("gateway unavailability during pre-retry reconciliation creates no child", async (t) => {
  const { checkoutCount, parent, retry, rows } = await retryFixture(t, { failQueries: true });
  const response = await retry();
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, "gateway_unavailable");
  assert.equal(parent.state, "pending");
  assert.equal(parent.retriedBy, undefined);
  assert.equal(rows.length, 1);
  assert.equal(checkoutCount(), 1);
});

test("parallel Pay again requests reserve one linked child and one gateway session", async (t) => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const api = await retryFixture(t, {
    beforeChildCheckout: async () => { entered.resolve(); await release.promise; },
  });
  const first = api.retry();
  await entered.promise;
  try {
    const duplicate = await api.retry();
    assert.equal(duplicate.status, 202);
    assert.equal((await duplicate.json()).code, "CHECKOUT_UNCONFIRMED");
  } finally {
    release.resolve();
  }
  const firstResponse = await first;
  assert.equal(firstResponse.status, 201);
  assert.equal(api.checkoutCount(), 2);
  assert.equal(api.rows.length, 2);
  assert.equal(api.parent.retriedBy, api.rows[1].tranId);
  assert.equal(api.rows[1].retryOf, api.parent.tranId);
  assert.equal(api.rows[1].idempotencyKey, `retry:${api.parent.tranId}:0`);
});

test("rejected retry children get a fresh sequence and late parent IPN stays creditable", async (t) => {
  const api = await retryFixture(t, { childResults: ["reject", "ready"] });
  const rejectedResponse = await api.retry();
  assert.equal(rejectedResponse.status, 422);
  const rejected = api.rows[1];
  assert.equal(rejected.checkoutStage, "rejected");
  assert.equal(rejected.retryOf, api.parent.tranId);
  assert.equal(api.parent.retriedBy, undefined);

  const readyResponse = await api.retry();
  assert.equal(readyResponse.status, 201);
  const child = api.rows[2];
  assert.equal(child.idempotencyKey, `retry:${api.parent.tranId}:1`);
  assert.equal(child.retryOf, api.parent.tranId);
  assert.equal(api.parent.retriedBy, child.tranId);

  for (const [row, validationId, bankReference] of [
    [child, "validation-child", "bank-child"],
    [api.parent, "validation-parent-late", "bank-parent-late"],
  ]) {
    const evidence = api.attempts.get(row.tranId);
    evidence.status = "VALID";
    evidence.val_id = validationId;
    evidence.bank_tran_id = bankReference;
    assert.equal((await api.ipn(row.tranId)).status, 200);
    assert.equal(row.state, "paid");
    assert.equal((await api.ipn(row.tranId)).status, 200);
  }
  assert.equal((await fundingSummary(api.db, "sandbox")).totalPaidMinor, 2 * 10005);
  const queue = await (await api.get("/reconciliation", "admin")).json();
  assert.equal(queue.total, 0, "a verified attempt removes the whole retry chain from actionable follow-up");
  assert.deepEqual(queue.items, []);
  assert.deepEqual(queue.possibleDoublePayments[0].tranIds.sort(), [api.parent.tranId, child.tranId].sort());
  assert.equal(api.parent.state, "paid");
  assert.equal(child.state, "paid");
  assert.equal(rejected.state, "pending");
});

test("follow-up shows only the latest unresolved attempt and hides any verified chain", async (t) => {
  const api = await fixture(t);
  let id = 0;
  const nextId = () => (++id).toString(16).padStart(30, "0");
  const add = (state, options = {}) => {
    const row = {
      tranId: nextId(), payerId: new ObjectId(api.actors[options.role ?? "donor"].id),
      environment: "sandbox", state, amountMinor: 10005, currency: "BDT",
      payerName: "Fixture", createdAt: new Date(Date.UTC(2026, 0, id)),
      ...(options.retryOf && { retryOf: options.retryOf }),
      ...(options.retriedBy && { retriedBy: options.retriedBy }),
      ...(options.checkoutStage && { checkoutStage: options.checkoutStage }),
      ...(state === "paid" && { verifiedAt: new Date(Date.UTC(2026, 0, id)) }),
    };
    api.rows.push(row);
    return row;
  };
  const link = (parent, child) => {
    parent.retriedBy = child.tranId;
    child.retryOf = parent.tranId;
  };

  const pendingOnly = add("pending");
  const failedOnly = add("failed");
  const pendingParent = add("pending");
  const pendingChild = add("pending");
  link(pendingParent, pendingChild);
  const failedPendingParent = add("failed");
  const failedPendingChild = add("pending");
  link(failedPendingParent, failedPendingChild);
  const pendingFailedParent = add("pending");
  const pendingFailedChild = add("failed");
  link(pendingFailedParent, pendingFailedChild);
  const failedParent = add("failed");
  const failedChild = add("failed");
  link(failedParent, failedChild);
  const pendingPaidParent = add("pending");
  const pendingFailedChild2 = add("failed");
  const pendingPaidChild = add("paid");
  link(pendingPaidParent, pendingFailedChild2);
  link(pendingFailedChild2, pendingPaidChild);
  const failedPaidParent = add("failed");
  const failedPaidChild = add("paid");
  link(failedPaidParent, failedPaidChild);
  const deepParent = add("failed");
  const deepChild = add("failed");
  const deepGrandchild = add("failed");
  const deepVerified = add("paid");
  link(deepParent, deepChild);
  link(deepChild, deepGrandchild);
  link(deepGrandchild, deepVerified);
  const rejected = add("pending", { checkoutStage: "rejected", retryOf: pendingParent.tranId });

  const readQueue = async () => (await api.get("/reconciliation", "admin")).json();
  const report = await readQueue();
  const ids = report.items.map((item) => item.tranId);
  assert.equal(report.total, 6);
  assert.deepEqual(new Set(ids), new Set([
    pendingOnly.tranId, failedOnly.tranId, pendingChild.tranId,
    failedPendingChild.tranId, pendingFailedChild.tranId, failedChild.tranId,
  ]));
  assert.equal(new Set(ids).size, ids.length);
  assert(report.items.every((item) => item.state !== "paid"));
  assert.equal(report.replacedItems.length, 1);
  assert(report.replacedItems.some((item) =>
    item.tranId === pendingPaidParent.tranId && item.replacedBy === pendingPaidChild.tranId));
  assert(report.possibleDoublePayments.length === 0);
  assert.equal(rejected.checkoutStage, "rejected");
  assert.deepEqual(await readQueue(), report, "repeated reads must not restore duplicate chain rows");
  assert.equal((await fundingSummary(api.db, "sandbox")).totalPaidMinor, 3 * 10005);
  assert.equal(api.rows.find((row) => row.tranId === pendingPaidParent.tranId).state, "pending");
  assert.equal(api.rows.find((row) => row.tranId === pendingPaidChild.tranId).state, "paid");
});

test("follow-up filters before paging, preserves unrelated attempts, and safely isolates malformed links", async (t) => {
  const api = await fixture(t);
  const donorId = new ObjectId(api.actors.donor.id);
  const otherId = new ObjectId(api.actors["other-donor"].id);
  const add = (tranId, state, payerId = donorId, extra = {}) => {
    const row = {
      tranId, payerId, environment: "sandbox", state, amountMinor: 10005, currency: "BDT",
      payerName: "Fixture", createdAt: new Date(Date.UTC(2026, 0, api.rows.length + 1)), ...extra,
    };
    api.rows.push(row);
    return row;
  };
  for (let index = 1; index <= 12; index++)
    add(index.toString(16).padStart(30, "0"), index % 2 ? "pending" : "failed");
  const parent = add("a".repeat(30), "pending");
  const child = add("b".repeat(30), "pending");
  parent.retriedBy = child.tranId;
  child.retryOf = parent.tranId;
  const orphan = add("c".repeat(30), "failed", donorId, { retryOf: "d".repeat(30) });
  const foreignParent = add("e".repeat(30), "pending");
  const foreignChild = add("f".repeat(30), "failed", otherId, { retryOf: foreignParent.tranId });
  const unrelatedSamePayerAndAmount = add("1".repeat(30), "failed");

  const first = await (await api.get("/reconciliation?page=1&pageSize=5", "admin")).json();
  const second = await (await api.get("/reconciliation?page=2&pageSize=5", "admin")).json();
  const repeated = await (await api.get("/reconciliation?page=1&pageSize=5", "admin")).json();
  assert.equal(first.total, 17);
  assert.equal(first.items.length, 5);
  assert.equal(second.items.length, 5);
  assert.deepEqual(first.items, repeated.items);
  assert.equal(new Set([...first.items, ...second.items].map((item) => item.tranId)).size, 10);
  const third = await (await api.get("/reconciliation?page=3&pageSize=5", "admin")).json();
  const fourth = await (await api.get("/reconciliation?page=4&pageSize=5", "admin")).json();
  const all = [...first.items, ...second.items, ...third.items, ...fourth.items];
  const listed = new Set(all.map((item) => item.tranId));
  assert(listed.has(child.tranId));
  assert(!listed.has(parent.tranId));
  assert(listed.has(orphan.tranId));
  assert(listed.has(foreignParent.tranId));
  assert(listed.has(foreignChild.tranId), "cross-payer retry references do not connect attempts");
  assert(listed.has(unrelatedSamePayerAndAmount.tranId));
  assert.equal(all.length, first.total);
});

test("retry cycles and contradictory reverse links fall back to separate attempts", async (t) => {
  const api = await fixture(t);
  const payerId = new ObjectId(api.actors.donor.id);
  const add = (tranId, state, extra = {}) => {
    const row = {
      tranId, payerId, environment: "sandbox", state, amountMinor: 10005, currency: "BDT",
      createdAt: new Date(Date.UTC(2026, 0, api.rows.length + 1)), ...extra,
    };
    api.rows.push(row);
    return row;
  };
  const cycleA = add("a".repeat(30), "pending", { retryOf: "b".repeat(30) });
  const cycleB = add("b".repeat(30), "failed", { retryOf: cycleA.tranId });
  const claimedParent = add("c".repeat(30), "pending", { retriedBy: "e".repeat(30) });
  const actualParent = add("d".repeat(30), "pending");
  const child = add("e".repeat(30), "failed", { retryOf: actualParent.tranId });
  const report = await (await api.get("/reconciliation", "admin")).json();
  const ids = new Set(report.items.map((item) => item.tranId));
  assert(ids.has(cycleA.tranId));
  assert(ids.has(cycleB.tranId));
  assert(ids.has(claimedParent.tranId));
  assert(ids.has(child.tranId));
  assert(!ids.has(actualParent.tranId), "the valid retryOf edge still resolves to its actual parent");
});

test("owner history and receipt never show a replaced parent as active pending", async (t) => {
  const api = await fixture(t);
  const payerId = new ObjectId(api.actors.donor.id);
  const parentId = "a".repeat(30);
  const childId = "b".repeat(30);
  const parent = {
    tranId: parentId, payerId, environment: "sandbox", state: "pending", amountMinor: 10005,
    currency: "BDT", createdAt: new Date("2026-01-01T00:00:00Z"), payerName: "Fixture",
  };
  const child = {
    tranId: childId, payerId, environment: "sandbox", state: "paid", amountMinor: 10005,
    currency: "BDT", createdAt: new Date("2026-01-02T00:00:00Z"), verifiedAt: new Date(),
    payerName: "Fixture", retryOf: parentId,
  };
  api.rows.push(parent, child);

  const history = await (await api.get("/my")).json();
  const parentReceipt = history.items.find((item) => item.tranId === parentId);
  assert.equal(parentReceipt.state, "replaced");
  assert.equal(parentReceipt.replacedBy, childId);
  assert.equal(history.items.find((item) => item.tranId === childId).state, "paid");
  const receipt = await (await api.get("/" + parentId)).json();
  assert.equal(receipt.state, "replaced");
  assert.equal(receipt.replacedBy, childId);
  assert.equal(receipt.tranId, parentId);
  assert.equal((await api.get("/" + parentId, "other-donor")).status, 404);
  assert.equal(parent.state, "pending");
  assert.equal(child.state, "paid");
  assert.equal((await fundingSummary(api.db, "sandbox")).totalPaidMinor, child.amountMinor);
});

test("a review attempt stays recoverable while independent payments verify exactly once", async (t) => {
  const attempts = new Map();
  const sessions = new Map();
  const queryCounts = new Map();
  const { post, rows, get, base, calls } = await fixture(t, async (url, init) => {
    if (init.method === "POST") {
      const form = new URLSearchParams(init.body);
      const tranId = form.get("tran_id");
      const sessionKey = `session-${tranId}`;
      const amount = form.get("total_amount");
      const attempt = {
        tran_id: tranId,
        sessionkey: sessionKey,
        status: "PENDING",
        amount,
        currency: "BDT",
        currency_type: "BDT",
        currency_amount: amount,
        store_id: settings.storeId,
        environment: settings.environment,
        risk_level: "0",
      };
      attempts.set(tranId, attempt);
      sessions.set(sessionKey, tranId);
      return Response.json({
        status: "SUCCESS", sessionkey: sessionKey, GatewayPageURL: gateway.GatewayPageURL,
      });
    }

    if (url.pathname.endsWith("merchantTransIDvalidationAPI.php")) {
      const tranId = url.searchParams.get("tran_id") ??
        sessions.get(url.searchParams.get("sessionkey"));
      const attempt = attempts.get(tranId);
      assert(attempt, "gateway query must identify a created transaction");
      queryCounts.set(tranId, (queryCounts.get(tranId) ?? 0) + 1);
      if (attempt.status === "AMBIGUOUS") {
        const record = { ...attempt, status: "PENDING" };
        return Response.json({ APIConnect: "DONE", no_of_trans_found: 2, element: [record, record] });
      }
      return Response.json({ APIConnect: "DONE", no_of_trans_found: 1, element: [attempt] });
    }

    assert(url.pathname.endsWith("validationserverAPI.php"), "only funding verification APIs are expected");
    const valId = url.searchParams.get("val_id");
    const evidence = [...attempts.values()].find((attempt) => attempt.val_id === valId);
    assert(evidence, "validation must use the matching transaction evidence");
    return Response.json({ ...evidence, status: "VALID" });
  });

  const firstResponse = await post(input, "donor", "review-attempt-original");
  assert.equal(firstResponse.status, 201);
  const first = await firstResponse.json();
  const original = rows.find((row) => row.tranId === first.tranId);
  assert(original);
  assert.equal(original.state, "pending");
  assert.equal(original.amountMinor, 10005);
  assert.equal(original.currency, "BDT");
  assert.equal(original.environment, "sandbox");

  attempts.get(first.tranId).status = "AMBIGUOUS";
  const reconcile = (tranId, role = "donor") => globalThis.fetch(
    `${base}/${tranId}/reconcile`, { method: "POST", headers: { authorization: role } },
  );
  const ambiguous = await reconcile(first.tranId);
  assert.equal(ambiguous.status, 409);
  assert.equal(original.state, "review");
  assert.equal((await (await get(`/${first.tranId}`)).json()).state, "review");
  const unpaidLedger = await (await get("/")).json();
  assert.equal(unpaidLedger.total, 0);
  assert.equal(unpaidLedger.totalPaidMinor, 0);

  const secondResponse = await post(input, "donor", "review-attempt-separate");
  assert.equal(secondResponse.status, 201);
  const second = await secondResponse.json();
  const separate = rows.find((row) => row.tranId === second.tranId);
  assert(separate);
  assert.notEqual(first.tranId, second.tranId);
  assert.notEqual(original.idempotencyKey, separate.idempotencyKey);
  assert.equal(rows.length, 2);
  assert.equal(original.state, "review");
  assert.equal(original.amountMinor, 10005);
  assert.equal((await (await get("/my")).json()).items.length, 2);

  for (const transaction of [first, second]) {
    const attempt = attempts.get(transaction.tranId);
    attempt.status = "VALID";
    attempt.val_id = `validation-${transaction.tranId.slice(-8)}`;
    attempt.bank_tran_id = `bank-${transaction.tranId.slice(-8)}`;
    const verified = await reconcile(transaction.tranId);
    assert.equal(verified.status, 200);
    assert.equal((await verified.json()).state, "paid");
    assert.equal(rows.find((row) => row.tranId === transaction.tranId).state, "paid");
  }

  const queriesAfterSettlement = calls.filter(([, options]) => options.method === "GET").length;
  for (const transaction of [first, second]) {
    const repeated = await reconcile(transaction.tranId);
    assert.equal(repeated.status, 200);
    const result = await repeated.json();
    assert.equal(result.state, "paid");
    assert.equal(result.message, "Payment verified successfully.");
  }
  assert.equal(calls.filter(([, options]) => options.method === "GET").length, queriesAfterSettlement);
  assert.equal(queryCounts.get(first.tranId), 3);
  assert.equal(queryCounts.get(second.tranId), 1);

  const ledger = await (await get("/", "admin")).json();
  assert.equal(ledger.total, 2);
  assert.equal(ledger.totalPaidMinor, 2 * 10005);
  assert.equal(ledger.uniqueContributors, 1);
  assert.deepEqual(new Set(ledger.items.map((item) => item.tranId)), new Set([first.tranId, second.tranId]));
  assert.deepEqual(rows.map((row) => row.state), ["paid", "paid"]);
});

test("checkout gateway failures retain safe categories and never become payment failures", async (t) => {
  const cases = [
    ["timeout", () => { throw Object.assign(new Error("private"), { name: "TimeoutError" }); }, 504, "gateway_timeout", "CHECKOUT_UNCONFIRMED"],
    ["DNS", () => { throw Object.assign(new TypeError("private"), { cause: { code: "ENOTFOUND" } }); }, 503, "gateway_dns_error", "CHECKOUT_UNCONFIRMED"],
    ["TLS", () => { throw Object.assign(new TypeError("private"), { cause: { code: "CERT_HAS_EXPIRED" } }); }, 503, "gateway_tls_error", "CHECKOUT_UNCONFIRMED"],
    ["HTTP error", () => new Response("private", { status: 500 }), 503, "gateway_http_error", "CHECKOUT_UNCONFIRMED"],
    ["malformed JSON", () => new Response("{", { headers: { "content-type": "application/json" } }), 502, "gateway_malformed_json", "CHECKOUT_UNCONFIRMED"],
    ["wrong content type", () => new Response("private"), 502, "gateway_content_type_invalid", "CHECKOUT_UNCONFIRMED"],
    ["missing redirect", () => Response.json({ status: "SUCCESS", sessionkey: "private-session" }), 502, "gateway_redirect_url_missing", "CHECKOUT_UNCONFIRMED"],
    ["invalid redirect", () => Response.json({ ...gateway, GatewayPageURL: "https://sandbox.sslcommerz.com.invalid/" }), 502, "gateway_redirect_url_invalid", "CHECKOUT_UNCONFIRMED"],
    ["invalid session", () => Response.json({ ...gateway, sessionkey: null }), 502, "gateway_session_invalid", "CHECKOUT_UNCONFIRMED"],
    ["invalid status", () => Response.json({ ...gateway, status: "MAYBE" }), 502, "gateway_status_invalid", "CHECKOUT_UNCONFIRMED"],
    ["rejected customer details", () => Response.json({
      status: "FAILED", failedreason: "Invalid customer details for fixture@example.invalid",
    }), 422, "gateway_customer_data_rejected", "CHECKOUT_REJECTED"],
    ["missing failure reason", () => Response.json({ status: "FAILED" }), 422, "gateway_rejected", "CHECKOUT_REJECTED"],
    ["invalid Sandbox credentials", () => Response.json({ status: "FAILED", failedreason: "Store Credential rejected" }), 422, "gateway_credentials_invalid", "CHECKOUT_REJECTED"],
    ["HTTP authentication failure", () => new Response("private", { status: 401 }), 422, "gateway_credentials_invalid", "CHECKOUT_REJECTED"],
  ];
  for (const [label, send, status, category, code] of cases) {
    await t.test(label, async (subtest) => {
      const { post, calls, rows, get } = await fixture(subtest, send);
      const response = await post();
      assert.equal(response.status, status);
      const result = await response.json();
      assert.equal(result.code, code);
      assert.equal(result.checkoutFailureCategory, category);
      assert.doesNotMatch(JSON.stringify(result), /private|fixture@example.invalid|Store Credential rejected/);
      if (category === "gateway_parameters_rejected")
        assert.match(result.error, /No payment was confirmed/);
      assert.equal(rows[0].state, "pending");
      assert.equal(rows[0].paidAt, undefined);
      assert.equal(rows[0].checkoutFailureCategory, category);
      assert(rows[0].checkoutIssueAt instanceof Date);
      if (code === "CHECKOUT_REJECTED") {
        assert.equal(rows[0].checkoutStage, "rejected");
        assert.equal((await post()).status, 422);
      } else {
        assert.equal(rows[0].checkoutStage, "unknown");
        assert.equal((await post()).status, 202);
        const queue = await (await get("/reconciliation", "admin")).json();
        assert.equal(queue.items[0].checkoutFailureCategory, category);
        const expectedHttpStatus = category === "gateway_timeout" || category === "gateway_dns_error" ||
          category === "gateway_tls_error" ? undefined : category === "gateway_http_error" ? 500 : 200;
        assert.equal(queue.items[0].checkoutHttpStatus, expectedHttpStatus);
        assert(queue.items[0].checkoutIssueAt);
        assert.doesNotMatch(JSON.stringify(queue), /private|fixture@example.invalid|sessionKey|checkoutUrl/i);
      }
      assert.equal(calls.length, 1);
    });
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
    assert.equal(rows[0].state, "review");
  }
});

test("explicit rejection ends only initiation, retry uses a fresh reference and a single new session", async (t) => {
  let count = 0;
  const { post, rows, calls } = await fixture(t, () => Response.json(
    count++ === 0 ? { status: "FAILED", failedreason: "private", sessionkey: "", GatewayPageURL: "" } : gateway,
  ));
  const first = await post();
  assert.equal(first.status, 422);
  const rejection = await first.json();
  assert.equal(rejection.code, "CHECKOUT_REJECTED");
  assert.equal(rejection.state, "pending");
  assert.doesNotMatch(JSON.stringify(rejection), /private/);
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
  const { post, calls, rows } = await fixture(t, () => {
    throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
  });
  assert.equal((await post()).status, 504);
  assert.equal(rows[0].checkoutStage, "unknown");
  const original = rows[0].tranId;
  for (const legacy of [false, true]) {
    if (legacy) delete rows[0].checkoutStage;
    for (const response of await Promise.all([post(), post()])) {
      assert.equal(response.status, 202);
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

function diagnosticSettings(flag) {
  const source = {
    ...env, NODE_ENV: "development", PAYMENT_DIAGNOSTIC_MODE: flag,
    PORT: "4100", CLIENT_ORIGIN: "http://localhost:3100",
    BETTER_AUTH_URL: "http://localhost:4100", SSLCOMMERZ_IS_LIVE: "false",
    BETTER_AUTH_SECRET: "isolated-local-auth-secret-with-sufficient-entropy-123",
    MONGODB_URI: "mongodb://127.0.0.1:27017/risklife_payment_test",
  };
  return createServerRuntime(source, () => ({})).funding;
}

async function payment(t, synchronize = false, config = settings) {
  const barrier = Promise.withResolvers();
  let validating = 0;
  const proof = { status: "VALID", amount: "100.05", currency_type: "BDT", currency_amount: "100.05",
    val_id: "validation-one", bank_tran_id: "bank-one", risk_level: "0", tran_date: "2026-12-22 10:00:00" };
  const query = {};
  const api = await fixture(t, async (url, init) => {
    if (init.method === "POST") return Response.json(gateway);
    assert.equal(url.origin, settings.gateway);
    assert.equal(url.searchParams.get("store_id"), settings.storeId);
    assert.equal(url.searchParams.get("store_passwd"), settings.password);
    assert.equal(url.searchParams.get("format"), "json");
    assert.equal(init.redirect, "error");
    const { no_of_trans_found: reportedCount, sessionFailure, transactionFailure,
      credentialFailure, noEnvelope, recordShape, transactionStatus, envelope, ...patch } = query;
    if (url.pathname.endsWith("merchantTransIDvalidationAPI.php")) {
      const bySession = url.searchParams.has("sessionkey");
      if (bySession) {
        assert.equal(url.searchParams.get("sessionkey"), gateway.sessionkey);
        if (sessionFailure === "timeout") throw Object.assign(new Error(), { name: "TimeoutError" });
        if (sessionFailure === "no-result")
          return Response.json({ APIConnect: "DONE", no_of_trans_found: 0, element: [] });
        if (sessionFailure === "dns")
          throw Object.assign(new TypeError(), { cause: { code: "ENOTFOUND" } });
        if (sessionFailure === "tls")
          throw Object.assign(new TypeError(), { cause: { code: "CERT_HAS_EXPIRED" } });
      } else {
        assert.equal(url.searchParams.get("tran_id"), proof.tran_id);
        if (transactionFailure === "no-result")
          return Response.json({ APIConnect: "DONE", no_of_trans_found: "0", element: [] });
        if (transactionFailure === "http")
          return Response.json({ errorReason: "temporary provider issue" }, { status: 502 });
        if (transactionFailure === "timeout")
          throw Object.assign(new Error(), { name: "TimeoutError" });
        if (transactionFailure === "dns")
          throw Object.assign(new TypeError(), { cause: { code: "EAI_AGAIN" } });
        if (transactionFailure === "tls")
          throw Object.assign(new TypeError(), { cause: { code: "ERR_TLS_CERT_ALTNAME_INVALID" } });
      }
      if (credentialFailure)
        return Response.json({ APIConnect: "FAILED", errorReason: "Invalid store credentials" });
      if (noEnvelope) return Response.json({ APIConnect: "DONE" });
      const count = reportedCount ?? 1;
      const record = {
        ...proof, ...(bySession && { sessionkey: gateway.sessionkey }),
        ...(transactionStatus && { status: transactionStatus }), ...patch,
      };
      let element = count === 0 || count === "0" ? [] :
        count === 2 || count === "2" ? [record, record] : [record];
      if (recordShape === "flat") return Response.json({ APIConnect: "DONE", ...record, no_of_trans_found: reportedCount });
      if (recordShape === "competing") element = [record, { ...record, status: "FAILED" }];
      if (recordShape === "nested-count") element = { no_of_trans_found: 2, data: [record] };
      if (recordShape === "siblings") element = { data: record, transactions: [{ ...record, status: "FAILED" }] };
      if (recordShape === "nested-conflict") element = { ...record, data: { ...record, amount: "999" } };
      if (recordShape === "singleton") element = record;
      if (recordShape === "nested") element = { data: { element: [record] } };
      if (recordShape === "numeric-keyed") element = { "0": record };
      if (recordShape === "nested-array-item") element = [{ data: record }];
      return Response.json({
        APIConnect: "DONE", no_of_trans_found: count,
        element, ...(bySession && envelope),
      });
    }
    assert.equal(url.pathname, "/validator/api/validationserverAPI.php");
    // Both HTTP handlers must have read pending before either can attempt its write.
    if (synchronize && ++validating === 1) {
      const timeout = globalThis.setTimeout(() => barrier.reject(new Error("Second callback missing")), 3000);
      try { await barrier.promise; } finally { globalThis.clearTimeout(timeout); }
    } else if (synchronize) barrier.resolve();
    if (proof.failure === "timeout") throw Object.assign(new Error(), { name: "TimeoutError" });
    if (proof.failure === "http")
      return Response.json({ errorReason: "temporary provider issue" }, { status: 502 });
    if (proof.failure === "invalid")
      return new Response("{", { headers: { "content-type": "application/json" } });
    if (proof.failure === "content-type") return new Response("status=VALID");
    return Response.json(proof);
  }, config);
  const { tranId } = await (await api.post()).json();
  proof.tran_id = tranId;
  const notify = (patch = {}, path = "ipn") => globalThis.fetch(api.base + "/" + path, {
    method: "POST", redirect: "manual",
    body: new globalThis.URLSearchParams({ tran_id: tranId, val_id: "validation-one", ...patch }),
  });
  const check = (role, body) => globalThis.fetch(api.base + "/" + tranId + "/reconcile", {
    method: "POST", headers: { authorization: role }, body,
  });
  return { ...api, proof, query, notify, check, row: api.rows[0], tranId };
}

test("reported sandbox pending BDT 1,000 payment is checked by its stored session key", async (t) => {
  const { proof, row, base, calls, get } = await payment(t);
  const tranId = "81c14ac748d93e85cfe01ea3e5792f";
  row.tranId = tranId;
  row.amountMinor = 100000;
  row.currency = "BDT";
  row.environment = "sandbox";
  row.state = "pending";
  row.checkoutStage = "ready";
  row.sessionKey = gateway.sessionkey;
  row.reconciliationIssue = "gateway_unavailable";
  row.reconciliationAction = "retry";
  proof.tran_id = tranId;
  proof.status = "FAILED";
  proof.amount = "1000.00";
  proof.currency_amount = "1000.00";
  delete proof.val_id;
  const response = await globalThis.fetch(base + "/" + tranId + "/reconcile", {
    method: "POST", headers: { authorization: "donor" },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    checked: true, state: "failed", code: "failed", message: "Gateway confirms payment failed.",
  });
  const queries = calls.filter(([, options]) => options.method === "GET");
  assert.equal(queries.length, 1);
  const [url, options] = queries[0];
  assert.equal(url.origin, settings.gateway);
  assert.equal(url.pathname, "/validator/api/merchantTransIDvalidationAPI.php");
  assert.equal(url.searchParams.get("sessionkey"), gateway.sessionkey);
  assert.equal(url.searchParams.get("tran_id"), null);
  assert.equal(url.searchParams.get("format"), "json");
  assert.equal(url.searchParams.get("store_id"), env.SSLCOMMERZ_STORE_ID);
  assert.equal(url.searchParams.get("store_passwd"), env.SSLCOMMERZ_STORE_PASSWORD);
  assert.equal(options.redirect, "error");
  assert.equal(row.state, "failed");
  assert.equal(row.paidAt, undefined);
  assert.equal(row.verifiedAt, undefined);
  assert.equal((await (await get("")).json()).totalPaidMinor, 0);
});

test("a legacy review record can be safely rechecked by its owner", async (t) => {
  const { proof, row, check, get } = await payment(t);
  row.state = "review";
  row.reconciliationIssue = "gateway_ambiguous_transaction";
  row.reconciliationAction = "review";
  proof.status = "CANCELLED";
  const response = await check("donor");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    checked: true, state: "canceled", code: "canceled", message: "Gateway confirms payment was canceled.",
  });
  assert.equal(row.state, "canceled");
  assert.equal(row.reconciliationIssue, undefined);
  assert.equal((await (await get("/my")).json()).items[0].state, "canceled");
  assert.equal((await (await get("")).json()).totalPaidMinor, 0);
});

test("a synthetic reported-shape Sandbox review with a saved session key reconciles safely", async (t) => {
  const { proof, row, check, calls, get } = await payment(t);
  row.amountMinor = 100000;
  row.currency = "BDT";
  row.environment = "sandbox";
  row.state = "review";
  row.checkoutStage = "ready";
  row.sessionKey = gateway.sessionkey;
  row.reconciliationIssue = "gateway_ambiguous_transaction";
  proof.tran_id = row.tranId;
  proof.status = "CANCELLED";
  proof.amount = "1000.00";
  proof.currency_type = "BDT";
  proof.currency_amount = "1000.00";
  delete proof.val_id;
  const response = await check("donor");
  assert.equal(response.status, 200);
  assert.equal(row.state, "canceled");
  assert.equal(calls.filter(([, options]) => options.method === "GET")[0][0].searchParams.get("sessionkey"),
    gateway.sessionkey);
  assert.equal((await (await get("")).json()).totalPaidMinor, 0);
});

test("matching PENDING evidence reopens an unresolved review as pending", async (t) => {
  const { proof, row, check } = await payment(t);
  row.state = "review";
  row.reconciliationIssue = "gateway_ambiguous_transaction";
  proof.status = "PENDING";
  const response = await check("donor");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    checked: true, state: "pending", code: "pending", message: "Payment is still pending.",
  });
  assert.equal(row.state, "pending");
  assert.equal(row.reconciliationIssue, "gateway_pending");
  assert.equal(row.reconciliationAction, "waiting");
});

test("transaction-ID query confirms FAILED when no session key is stored", async (t) => {
  const { proof, row, check, calls } = await payment(t);
  delete row.sessionKey;
  proof.status = "FAILED";
  assert.equal((await check("donor")).status, 200);
  const [url] = calls.filter(([, options]) => options.method === "GET").at(0);
  assert.equal(url.pathname, "/validator/api/merchantTransIDvalidationAPI.php");
  assert.equal(url.searchParams.get("tran_id"), row.tranId);
  assert.equal(url.searchParams.get("sessionkey"), null);
  assert.equal(row.state, "failed");
});

test("transaction-ID fallback succeeds after temporary session-key query failure", async (t) => {
  const { proof, row, query, check, calls } = await payment(t);
  query.sessionFailure = "timeout";
  proof.status = "FAILED";
  const response = await check("donor");
  assert.equal(response.status, 200);
  assert.equal(row.state, "failed");
  const queries = calls.filter(([, options]) => options.method === "GET");
  assert.equal(queries.length, 2);
  assert.equal(queries[0][0].searchParams.get("sessionkey"), gateway.sessionkey);
  assert.equal(queries[1][0].searchParams.get("tran_id"), row.tranId);
});

test("transaction-ID fallback runs when session-key query returns no transaction", async (t) => {
  const { proof, row, query, check, calls } = await payment(t);
  query.sessionFailure = "no-result";
  proof.status = "FAILED";
  assert.equal((await check("donor")).status, 200);
  assert.equal(row.state, "failed");
  const queries = calls.filter(([, options]) => options.method === "GET");
  assert.equal(queries.length, 2);
  assert.equal(queries[0][0].searchParams.get("sessionkey"), gateway.sessionkey);
  assert.equal(queries[1][0].searchParams.get("tran_id"), row.tranId);
});

test("VALID and corroborated VALIDATED evidence require exact BDT amount and currency", async (t) => {
  for (const status of ["VALID", "VALIDATED"]) {
    const { proof, row, check, get } = await payment(t);
    proof.status = status;
    const response = await check("donor");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      checked: true, state: "paid", code: "verified", message: "Payment verified successfully.",
    });
    assert.equal(row.state, "paid");
    assert(row.verifiedAt instanceof Date);
    assert.equal((await (await get("")).json()).totalPaidMinor, 10005);
  }
});

test("PENDING remains pending and is recorded as waiting", async (t) => {
  const { proof, row, check, get } = await payment(t);
  proof.status = "PENDING";
  const response = await check("donor");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    checked: true, state: "pending", code: "pending", message: "Payment is still pending.",
  });
  assert.equal(row.state, "pending");
  assert.equal(row.reconciliationAction, "waiting");
  assert.equal(row.gatewayResponseCategory, "transaction_pending");
  assert.equal((await (await get("")).json()).totalPaidMinor, 0);
});

for (const [failure, issue, httpStatus] of [
  ["timeout", "gateway_timeout", 503],
  ["dns", "gateway_dns_error", 503],
  ["tls", "gateway_tls_error", 503],
]) test("gateway " + failure + " failures remain pending with safe diagnostics", async (t) => {
  const { query, row, check, calls } = await payment(t);
  query.sessionFailure = failure;
  query.transactionFailure = failure;
  const response = await check("donor");
  assert.equal(response.status, httpStatus);
  assert.equal(row.state, "pending");
  assert.equal(row.reconciliationIssue, issue);
  assert(row.lastCheckedAt instanceof Date);
  assert.doesNotMatch(await response.text(), /fixture-only|private-session|stack|TypeError/);
  assert.equal(calls.filter(([, options]) => options.method === "GET").length, 2);
});

test("invalid sandbox credentials are distinguished and never fail a payment", async (t) => {
  const { query, row, check, calls } = await payment(t);
  query.credentialFailure = true;
  const logged = [];
  const originalInfo = console.info;
  console.info = (entry) => logged.push(entry);
  let response;
  try {
    response = await check("donor");
  } finally {
    console.info = originalInfo;
  }
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: "Gateway credentials or configuration need attention.", code: "gateway_configuration",
  });
  assert.equal(row.state, "pending");
  assert.equal(row.reconciliationIssue, "gateway_credentials_invalid");
  assert.equal(row.reconciliationAction, "review");
  assert.equal(row.gatewayResponseCategory, "api_connect_failed");
  assert.doesNotMatch(JSON.stringify(logged), /fixture-only|private-session|Invalid store credentials/);
  assert.equal(calls.filter(([, options]) => options.method === "GET").length, 2);
});

test("CANCELED maps to canceled and risky VALID stays under manual review", async (t) => {
  const canceled = await payment(t);
  canceled.proof.status = "CANCELED";
  const canceledResponse = await canceled.check("donor");
  assert.equal(canceledResponse.status, 200);
  assert.deepEqual(await canceledResponse.json(), {
    checked: true, state: "canceled", code: "canceled", message: "Gateway confirms payment was canceled.",
  });
  assert.equal(canceled.row.state, "canceled");

  const risky = await payment(t);
  risky.proof.risk_level = "1";
  const riskResponse = await risky.check("donor");
  assert.equal(riskResponse.status, 200);
  assert.deepEqual(await riskResponse.json(), {
    checked: true, state: "risk_hold", code: "manual_review", message: "Payment needs manual review.",
  });
  assert.equal(risky.row.state, "risk_hold");
  assert.equal((await (await risky.get("")).json()).totalPaidMinor, 0);
});

test("non-JSON gateway responses are categorized and kept out of the verified ledger", async (t) => {
  const { proof, row, check } = await payment(t);
  proof.failure = "content-type";
  const response = await check("donor");
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: "We could not confirm the payment status yet. Your contribution has not been marked successful. Please try again later.",
    code: "manual_review",
  });
  assert.equal(row.state, "review");
  assert.equal(row.reconciliationIssue, "gateway_content_type_invalid");
  assert.equal(row.gatewayResponseCategory, "non_json_response");
});

for (const [label, patch, code, state = "pending"] of [
  ["wrong validation ID", { val_id: "another" }, 409, "review"],
  ["invalid provider ID", { status: "INVALID" }, 409, "review"],
  ["wrong transaction", { tran_id: "b".repeat(30) }, 409, "review"],
  ["wrong amount", { amount: "100.06" }, 409, "review"],
  ["wrong original amount", { currency_amount: "100.04" }, 409, "review"],
  ["wrong currency", { currency_type: "USD" }, 409, "review"],
  ["wrong store", { store_id: "other" }, 409, "review"],
  ["wrong environment", { environment: "live" }, 409, "review"],
  ["unmatched VALIDATED", { status: "VALIDATED", bank_tran_id: "" }, 409, "review"],
  ["timeout", { failure: "timeout" }, 503],
  ["malformed", { failure: "invalid" }, 503, "review"],
  ["unavailable", { failure: "http" }, 503],
  ["failed", { status: "FAILED" }, 200, "failed"],
  ["expired", { status: "EXPIRED" }, 200, "failed"],
  ["cancel", { status: "CANCELLED" }, 200, "canceled"],
  ["unattempted", { status: "UNATTEMPTED" }, 200],
  ["risk", { risk_level: 1 }, 200, "risk_hold"],
  ["unknown risk", { risk_level: null }, 200, "risk_hold"],
]) test("notification handles " + label + " without credit", async (t) => {
  const { proof, notify, row, get } = await payment(t);
  Object.assign(proof, patch);
  const response = await notify();
  assert.equal(response.status, code);
  if (code === 503) assert.equal(response.headers.get("retry-after"), "30");
  assert.equal(row.state, state);
  assert.equal(row.verifiedAt, undefined);
  if (state === "risk_hold") {
    proof.risk_level = "0";
    await notify();
    assert.equal(row.state, "risk_hold");
  }
  assert.equal((await (await get("")).json()).totalPaidMinor, 0);
});

test("unknown, unsigned malformed and forged notifications cannot insert or change records", async (t) => {
  const { notify, calls, rows } = await payment(t);
  for (const patch of [{ tran_id: "" }, { val_id: "" }, { val_id: "$invalid" }, { verify_sign: "bad" }])
    assert.equal((await notify(patch)).status, 400);
  assert.equal((await notify({ tran_id: "0".repeat(30) })).status, 404);
  assert.equal(calls.length, 1);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].state, "pending");
});

test("public payment callbacks are throttled before additional provider verification", async (t) => {
  const { proof, notify, calls, row } = await payment(t);
  proof.failure = "timeout";

  for (let index = 0; index < 59; index++)
    assert.equal((await notify()).status, 503);
  assert.equal((await notify({}, "return/success")).status, 303);

  const providerCalls = calls.length;
  const limited = await notify();
  assert.equal(limited.status, 429);
  assert(limited.headers.get("retry-after"));
  assert.equal(calls.length, providerCalls);
  assert.equal(row.state, "pending");
});

test("funding limiter fixture preserves counters across repeated collection access", async (t) => {
  const { db } = await fixture(t);
  assert.strictEqual(db.collection("rateLimits"), db.collection("rateLimits"));
  const store = new MongoRateLimitStore(db, "fixture-counter");
  store.init({ windowMs: 60_000 });
  const counts = await Promise.all([
    store.increment("same-client"),
    store.increment("same-client"),
    store.increment("same-client"),
  ]);
  assert.deepEqual(counts.map(({ totalHits }) => totalHits), [1, 2, 3]);
});

test("donors and volunteers cannot reconcile another payer's funding attempt", async (t) => {
  const { check, calls, row } = await payment(t);
  assert.equal((await check("other-donor")).status, 404);
  assert.equal((await check("volunteer")).status, 404);
  assert.equal(row.state, "pending");
  assert.equal(calls.length, 1);
});

for (const order of ["ipn first", "return first", "concurrent"]) {
  test("one verified credit for " + order + ", repeated validation and late cancellation", async (t) => {
    const { proof, notify, row, get, rows, tranId } = await payment(t, order === "concurrent");
    const ipn = () => notify();
    const browser = () => notify({}, "return/success");
    const [a, b] = order === "concurrent" ? await Promise.all([ipn(), browser()])
      : order === "ipn first" ? [await ipn(), await browser()] : [await browser(), await ipn()];
    assert.equal(a.status, order === "return first" ? 303 : 200);
    assert.equal(b.status, order === "return first" ? 200 : 303);
    assert.equal(row.state, "paid");
    assert.equal(row.valId, proof.val_id);
    assert(row.verifiedAt instanceof Date);
    const timestamp = row.verifiedAt;
    proof.status = "VALIDATED";
    assert.equal((await ipn()).status, 200);
    proof.bank_tran_id = "different";
    assert.equal((await ipn()).status, 200);
    await notify({ val_id: "" }, "return/cancel");
    await notify({ val_id: "" }, "return/fail");
    assert.equal(row.verifiedAt, timestamp);
    assert.equal(row.state, "paid");
    rows.push(...["pending", "risk_hold", "failed", "canceled"].map((state) => ({ ...row, state })),
      { ...row, environment: "live" }, { ...row, verifiedAt: undefined });
    const ledger = await (await get("", "volunteer")).json();
    assert.equal(ledger.totalPaidMinor, 10005);
    assert.equal(ledger.total, 1);
    assert.deepEqual(Object.keys(ledger.items[0]).sort(), ["amountMinor", "paidAt", "payerName", "state"]);
    assert.deepEqual(Object.keys(ledger.recent[0]).sort(), ["amountMinor", "paidAt", "payerName", "state"]);
    const receipt = await (await get("/" + tranId)).json();
    assert.equal(receipt.state, "paid");
    assert.doesNotMatch(JSON.stringify(receipt), /valId|bankTranId|checkoutUrl|sessionKey|merchant/);
  });
}

test("only the owner can request a trusted session lookup and cannot supply status", async (t) => {
  const { check, get, calls, row } = await payment(t);
  assert.equal((await get("", "")).status, 401);
  assert.equal((await check("")).status, 401);
  assert.equal((await check("admin")).status, 404);
  assert.equal((await check("donor", "paid")).status, 400);
  assert.equal(calls.length, 1);
  assert.equal((await check("donor")).status, 200);
  assert.equal(calls.length, 3);
  assert.equal(row.state, "paid");
});

test("missing validation ID on cancellation uses trusted session status", async (t) => {
  const { proof, notify, row } = await payment(t);
  proof.status = "CANCELLED";
  assert.equal((await notify({ val_id: "", status: "CANCELLED" })).status, 200);
  assert.equal(row.state, "canceled");
});

test("browser cancellation returns do not cancel; the matching IPN remains authoritative", async (t) => {
  const { proof, notify, row, get, calls } = await payment(t);
  proof.status = "CANCELLED";
  const first = await notify({ val_id: "", status: "CANCELLED" }, "return/cancel");
  assert.equal(first.status, 303);
  assert.equal(row.state, "pending");
  assert.equal(row.lastCheckedAt, undefined);
  assert.equal((await notify({ val_id: "", status: "CANCELLED" }, "return/cancel")).status, 303);
  assert.equal(calls.length, 1, "both browser cancel returns must avoid the gateway");
  assert.equal((await notify({ val_id: "", status: "CANCELLED" })).status, 200);
  assert.equal(row.state, "canceled");
  const latestCheck = row.lastCheckedAt;
  assert(latestCheck instanceof Date);
  const gatewayCalls = calls.length;
  assert.equal((await notify({ val_id: "", status: "CANCELLED" })).status, 200);
  assert.equal(row.lastCheckedAt, latestCheck);
  assert.equal(calls.length, gatewayCalls);
  assert.equal((await (await get("")).json()).totalPaidMinor, 0);
});

test("browser cancellation cannot race or downgrade an IPN-verified payment", async (t) => {
  const { proof, query, notify, row, get, db } = await payment(t);
  proof.status = "VALID";
  query.transactionStatus = "CANCELLED";
  const [cancel, ipn] = await Promise.all([
    notify({ val_id: "", status: "CANCELLED" }, "return/cancel"),
    notify(),
  ]);
  assert.equal(cancel.status, 303);
  assert.equal(ipn.status, 200);
  assert.equal(row.state, "paid");
  assert(row.verifiedAt instanceof Date);
  assert.equal((await fundingSummary(db, "sandbox")).totalPaidMinor, 10005);
  assert.equal((await (await get("")).json()).totalPaidMinor, 10005);
});
test("duplicate parallel IPNs and reused gateway references cannot create additional credits", async (t) => {
  const { rows, row, notify, proof, get, indexes } = await payment(t, true);
  assert.deepEqual(indexes.filter((index) => index.unique && index.partialFilterExpression).map((index) => index.key),
    [{ environment: 1, valId: 1 }, { environment: 1, bankTranId: 1 }]);
  const results = await Promise.all([notify(), notify()]);
  assert.deepEqual(results.map((response) => response.status), [200, 200]);
  const other = { ...row, tranId: "c".repeat(30), state: "pending", valId: undefined, bankTranId: undefined, verifiedAt: undefined };
  rows.push(other);
  proof.tran_id = other.tranId;
  proof.val_id = "another-validation";
  assert.equal((await notify({ tran_id: other.tranId, val_id: proof.val_id })).status, 409);
  assert.equal(other.state, "pending");
  assert.equal((await (await get("")).json()).totalPaidMinor, 10005);
});

test("live host selection is explicit and constrained to production HTTPS without sending requests", () => {
  const config = readFundingEnv({ ...env, NODE_ENV: "production", SSLCOMMERZ_IS_LIVE: "true",
    BETTER_AUTH_URL: "https://api.example.invalid", CLIENT_ORIGIN: "https://client.example.invalid" });
  assert.equal(config.gateway, "https://securepay.sslcommerz.com");
  assert.equal(config.environment, "live");
  assert.equal(settings.gateway, "https://sandbox.sslcommerz.com");
});

for (const status of ["VALID", "VALIDATED"]) {
  test("legacy reservation recovered once using session and validation " + status, async (t) => {
    const { proof, row, check, calls, get, db } = await payment(t);
    delete row.merchant;
    delete row.checkoutStage;
    proof.status = status;
    assert.equal((await check("donor")).status, 200);
    assert.equal(row.state, "paid");
    const before = row.verifiedAt;
    assert.equal((await check("donor")).status, 200);
    assert.equal(calls.length, 3);
    assert.equal(row.verifiedAt, before);
    assert.equal((await (await get("/my")).json()).items[0].state, "paid");
    for (const role of ["volunteer", "admin", "donor"]) {
      const ledger = await (await get("", role)).json();
      assert.equal(ledger.total, 1);
      assert.equal(ledger.totalPaidMinor, 10005);
    }
    assert.equal((await fundingSummary(db, "sandbox")).totalPaidMinor, 10005);
  });
}

test("merchant-scoped reference lookup requires one unambiguous result", async (t) => {
  const { proof, query, row, check } = await payment(t);
  delete row.sessionKey;
  proof.status = "VALIDATED";
  query.no_of_trans_found = 2;
  assert.equal((await check("donor")).status, 409);
  assert.equal(row.reconciliationIssue, "gateway_ambiguous_transaction");
  assert.equal(row.state, "review");
  query.no_of_trans_found = 1;
  assert.equal((await check("donor")).status, 200);
  assert.equal(row.state, "paid");
});

test("APIConnect DONE without a transaction envelope moves to review without credit", async (t) => {
  const { query, row, check, get, calls } = await payment(t);
  query.noEnvelope = true;
  const response = await check("donor");
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: "We could not confirm the payment status yet. Your contribution has not been marked successful. Please try again later.",
    code: "manual_review",
  });
  assert.equal(row.state, "review");
  assert.equal(row.reconciliationIssue, "gateway_ambiguous_transaction");
  assert.equal(row.reconciliationAction, "review");
  assert.equal(calls.filter(([, init]) => init.method === "GET").length, 2);
  assert.equal((await (await get("")).json()).totalPaidMinor, 0);
});

function flatQuery(query, patch = {}) {
  Object.assign(query, {
    recordShape: "flat", amount: "100.05", currency: "BDT",
    currency_type: "", currency_amount: "", ...patch,
  });
}

for (const status of ["VALID", "VALIDATED"]) {
  test(`flat Sandbox ${status} requires order validation and credits once`, async (t) => {
    const { query, proof, check, row, calls, get } = await payment(t);
    flatQuery(query, { sessionFailure: "no-result" });
    proof.status = status;
    row.state = "review";
    assert.equal((await (await check("donor")).json()).state, "paid");
    assert.equal((await (await check("donor")).json()).state, "paid");
    assert.equal(calls.filter(([url]) => url.pathname?.endsWith("/validationserverAPI.php")).length, 1);
    assert.equal((await (await get("")).json()).totalPaidMinor, 10005);
  });
}

for (const [label, patch, state] of [
  ["failed attempt", { status: "FAILED" }, "failed"],
  ["unattempted checkout reporting FAILED", { status: "FAILED", bank_tran_id: "", val_id: "" }, "pending"],
  ["pending", { status: "PENDING" }, "pending"],
  ["missing validation", { val_id: "" }, "review"],
  ["missing amount", { amount: undefined }, "review"],
  ["mixed transaction shapes", { element: [{ status: "FAILED" }] }, "review"],
  ["conflicting count", { no_of_trans_found: 2 }, "review"],
  ["conflicting currency", { currency_type: "USD" }, "review"],
  ["conflicting amount", { currency_amount: "100.06" }, "review"],
  ["wrong reference", { tran_id: "b".repeat(30) }, "review"],
]) {
  test(`flat Sandbox query does not credit ${label}`, async (t) => {
    const { query, check, row, get } = await payment(t);
    flatQuery(query, patch);
    await check("donor");
    assert.equal(row.state, state);
    assert.equal(row.verifiedAt, undefined);
    assert.equal((await (await get("")).json()).totalPaidMinor, 0);
  });
}

for (const [label, patch, expected] of [
  ["wrong validated amount", { amount: "99.00" }, "review"],
  ["wrong validation ID", { val_id: "other" }, "review"],
  ["conflicting bank reference", { bank_tran_id: "different" }, "review"],
  ["risky order", { risk_level: "1" }, "risk_hold"],
]) {
  test(`flat query still checks order validation for ${label}`, async (t) => {
    const { query, proof, check, row, get } = await payment(t);
    flatQuery(query, { bank_tran_id: proof.bank_tran_id, val_id: proof.val_id, risk_level: "0" });
    Object.assign(proof, patch);
    await check("donor");
    assert.equal(row.state, expected);
    assert.equal(row.verifiedAt, undefined);
    assert.equal((await (await get("")).json()).totalPaidMinor, 0);
  });
}

for (const [label, envelope, status, recordShape] of [
  ["failed outer and valid inner", { status: "FAILED", tran_id: "c".repeat(30), amount: "999.00" }],
  ["valid outer and failed inner", { status: "VALID" }, "FAILED"],
  ["conflicting references", { tran_id: "other" }],
  ["conflicting amounts", { amount: "99.99" }],
  ["conflicting currency", { currency: "USD" }],
  ["conflicting merchant", { store_id: "other" }],
  ["conflicting environment", { environment: "live" }],
  ["two records", undefined, "VALID", "competing"],
  ["conflicting nested count", undefined, "VALID", "nested-count"],
  ["two nested wrappers", undefined, "VALID", "siblings"],
  ["nested record with another candidate", undefined, "VALID", "nested-conflict"],
]) {
  test(`ambiguous merchant response stays uncredited: ${label}`, async (t) => {
    const { query, check, row, get, calls } = await payment(t);
    // A clean transaction-ID fallback must not rescue conflicting session evidence.
    Object.assign(query, { envelope, transactionStatus: status, recordShape });
    const response = await check("donor");
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, "manual_review");
    assert.equal(row.reconciliationIssue, "gateway_ambiguous_transaction");
    assert.equal(row.state, "review");
    assert.equal(row.verifiedAt, undefined);
    assert.equal(calls.some(([url]) => url.pathname?.endsWith("/validationserverAPI.php")), false);
    assert.equal((await (await get("")).json()).totalPaidMinor, 0);
  });
}

test("mixed order validation cannot authorize a direct query", async (t) => {
  const { proof, query, row, check, calls } = await payment(t);
  flatQuery(query);
  proof.element = [{ status: "FAILED", tran_id: "other" }];
  // Attach the conflicting element only to the independent validation response.
  query.element = undefined;
  assert.equal((await check("donor")).status, 409);
  assert(calls.some(([url]) => url.pathname?.endsWith("/validationserverAPI.php")));
  assert.equal(row.state, "review");
  assert.equal(row.verifiedAt, undefined);
});

for (const flag of [undefined, "false"]) {
  test(`no detailed Sandbox logs with diagnostic flag ${flag}`, async (t) => {
    const { check } = await payment(t, false, diagnosticSettings(flag));
    const info = t.mock.method(console, "info", () => {});
    assert.equal((await check("donor")).status, 200);
    const events = info.mock.calls.map(call => JSON.parse(call.arguments[0]).event);
    assert(events.includes("validation_succeeded"));
    assert(!events.includes("gateway_query_diagnostic"));
  });
}

test("Sandbox query diagnostics report response shape without logging sensitive values", async (t) => {
  const { proof, query, row, check } = await payment(t, false, diagnosticSettings("true"));
  query.sessionFailure = "no-result";
  query.sessionkey = gateway.sessionkey;
  query.store_id = settings.storeId;
  query.environment = settings.environment;
  query.untrustedFieldMarker = "private";
  query.customer_email = "payer@example.invalid";
  query.cus_name = "Sensitive customer marker";
  query.cus_add1 = "Sensitive billing address marker";
  query.store_passwd = "Sensitive password marker";
  query.val_id = "sensitive-validation-marker";
  query.bank_tran_id = "sensitive-bank-reference";
  proof.status = "FAILED";
  delete proof.val_id;

  const logged = [];
  const originalInfo = console.info;
  console.info = (entry) => logged.push(entry);
  let response;
  try {
    response = await check("donor");
  } finally {
    console.info = originalInfo;
  }

  assert.equal(response.status, 200);
  assert.equal(row.state, "failed");
  const diagnostics = logged.map((entry) => JSON.parse(entry))
    .filter((entry) => entry.event === "gateway_query_diagnostic");
  assert.equal(diagnostics.length, 2);
  assert.deepEqual(diagnostics.map(({ queryMode, attempted }) => ({ queryMode, attempted })), [
    { queryMode: "sessionkey", attempted: true },
    { queryMode: "tran_id", attempted: true },
  ]);
  assert.deepEqual(diagnostics[0], {
    module: "funding",
    event: "gateway_query_diagnostic",
    queryMode: "sessionkey",
    attempted: true,
    httpStatus: 200,
    contentType: "application/json",
    APIConnect: "DONE",
    no_of_trans_found: { exists: true, jsonType: "number", value: 0 },
    element: { exists: true, jsonType: "array" },
    normalizedCandidateCount: 0,
    candidates: [],
  });
  assert.equal(diagnostics[1].no_of_trans_found.jsonType, "number");
  assert.equal(diagnostics[1].no_of_trans_found.value, 1);
  assert.equal(diagnostics[1].element.jsonType, "array");
  assert.equal(diagnostics[1].normalizedCandidateCount, 1);
  assert.deepEqual(diagnostics[1].candidates[0].match, {
    tranId: true,
    session: true,
    amount: true,
    currency: true,
    merchant: true,
    environment: true,
  });
  assert.deepEqual(diagnostics[1].candidates[0].matchFieldPresent, {
    tranId: true,
    session: true,
    amount: true,
    currency: true,
    merchant: true,
    environment: true,
  });
  assert.equal(diagnostics[1].candidates[0].status, "FAILED");
  assert.equal(diagnostics[1].candidates[0].riskClassification, "low");
  assert(diagnostics[1].candidates[0].fieldNames.includes("tran_id"));
  assert(diagnostics[1].candidates[0].fieldNames.includes("store_id"));
  assert.equal(diagnostics[1].candidates[0].fieldNames.includes("customer_email"), false);
  assert.equal(diagnostics[1].candidates[0].fieldNames.includes("cus_name"), false);
  assert.equal(diagnostics[1].candidates[0].fieldNames.includes("cus_add1"), false);
  assert.equal(diagnostics[1].candidates[0].fieldNames.includes("store_passwd"), false);

  const serializedLogs = logged.join("\n");
  for (const secret of [
    gateway.sessionkey,
    settings.storeId,
    settings.password,
    row.tranId,
    row.tranId.slice(-10),
    "untrustedFieldMarker",
    "payer@example.invalid",
    "Sensitive customer marker",
    "Sensitive billing address marker",
    "Sensitive password marker",
    "sensitive-validation-marker",
    "sensitive-bank-reference",
    "https://sandbox.sslcommerz.com",
  ]) assert.equal(serializedLogs.includes(secret), false);
});

test("Sandbox query diagnostics mark network attempts without response data", async (t) => {
  const { query, check } = await payment(t, false, diagnosticSettings("true"));
  query.sessionFailure = "timeout";
  query.transactionFailure = "timeout";

  const logged = [];
  const originalInfo = console.info;
  console.info = (entry) => logged.push(entry);
  let response;
  try {
    response = await check("donor");
  } finally {
    console.info = originalInfo;
  }

  assert.equal(response.status, 503);
  const diagnostics = logged.map((entry) => JSON.parse(entry))
    .filter((entry) => entry.event === "gateway_query_diagnostic");
  assert.deepEqual(diagnostics.map(({ queryMode, attempted, httpStatus, contentType }) =>
    ({ queryMode, attempted, httpStatus, contentType })), [
    { queryMode: "sessionkey", attempted: true, httpStatus: null, contentType: null },
    { queryMode: "tran_id", attempted: true, httpStatus: null, contentType: null },
  ]);
  assert(diagnostics.every((entry) =>
    entry.APIConnect === "missing" &&
    entry.no_of_trans_found.jsonType === "missing" &&
    entry.element.jsonType === "missing" &&
    entry.normalizedCandidateCount === 0 &&
    entry.candidates.length === 0));
});

test("Sandbox query diagnostics are disabled in production", async (t) => {
  const { proof, check } = await payment(t, false, diagnosticSettings("true"));
  proof.status = "FAILED";
  delete proof.val_id;

  const originalNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  const logged = [];
  const originalInfo = console.info;
  console.info = (entry) => logged.push(entry);
  let response;
  try {
    response = await check("donor");
  } finally {
    console.info = originalInfo;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }

  assert.equal(response.status, 200);
  assert.equal(logged.some((entry) => JSON.parse(entry).event === "gateway_query_diagnostic"), false);
});

test("Sandbox query diagnostics are limited to owner Check Payment requests", async (t) => {
  const { proof, row, base } = await payment(t, false, diagnosticSettings("true"));
  proof.status = "FAILED";
  delete proof.val_id;

  const logged = [];
  const originalInfo = console.info;
  console.info = (entry) => logged.push(entry);
  let response;
  try {
    response = await globalThis.fetch(base + "/reconciliation/" + row.tranId, {
      method: "POST",
      headers: { authorization: "admin" },
    });
  } finally {
    console.info = originalInfo;
  }

  assert.equal(response.status, 200);
  assert.equal(logged.some((entry) => JSON.parse(entry).event === "gateway_query_diagnostic"), false);
});

test("empty transaction results stay uncredited and are available for later review", async (t) => {
  const { query, row, check, calls } = await payment(t);
  query.sessionFailure = "no-result";
  query.transactionFailure = "no-result";
  const response = await check("donor");
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, "manual_review");
  assert.equal(row.state, "review");
  assert.equal(row.reconciliationIssue, "gateway_transaction_not_found");
  assert.equal(calls.filter(([, options]) => options.method === "GET").length, 2);
});

for (const shape of ["singleton", "nested", "numeric-keyed", "nested-array-item"])
  test(`a matching FAILED transaction is parsed from ${shape} element data`, async (t) => {
    const { proof, query, row, check, calls } = await payment(t);
    query.recordShape = shape;
    proof.status = "FAILED";
    const logged = [];
    const originalInfo = console.info;
    console.info = (entry) => logged.push(entry);
    let response;
    try {
      response = await check("donor");
    } finally {
      console.info = originalInfo;
    }
    assert.equal(response.status, 200);
    assert.equal(row.state, "failed");
    assert.equal(calls.filter(([, options]) => options.method === "GET").length, 1);
    const events = logged.map((entry) => JSON.parse(entry).event);
    assert(events.includes("funding_record_loaded"));
    assert(events.includes("gateway_transaction_matched"));
    assert.equal(events.includes("transaction_found"), false);
    assert.doesNotMatch(logged.join(""), /private-session|fixture-only/);
  });

for (const [patch, reason] of [
  [{ bank_tran_id: "different" }, "conflicting_evidence"],
  [{ val_id: "" }, "missing_validation"],
  [{ tran_id: "b".repeat(30) }, "gateway_transaction_mismatch"],
  [{ amount: "1000.00" }, "amount_mismatch"],
  [{ currency_type: "USD" }, "currency_mismatch"],
  [{ environment: "live" }, "environment_mismatch"],
  [{ store_id: "other" }, "merchant_mismatch"],
  [{ sessionkey: "other" }, "session_mismatch"],
]) test("manual review on inconsistent VALIDATED evidence " + reason, async (t) => {
  const { proof, row, query, check } = await payment(t);
  proof.status = "VALIDATED";
  Object.assign(query, patch);
  assert.equal((await check("donor")).status, 409);
  assert.equal(row.reconciliationAction, "review");
  assert.equal(row.reconciliationIssue, reason === "missing_validation" ? "gateway_missing_validation" :
    reason === "session_mismatch" ? "gateway_session_mismatch" : reason);
  assert.equal(row.state, "review");
  assert(row.lastCheckedAt instanceof Date);
});

test("timeout then failed database write can recover VALIDATED without a second checkout", async (t) => {
  const { proof, row, check, collection, calls } = await payment(t);
  proof.failure = "timeout";
  assert.equal((await check("donor")).status, 503);
  assert.equal(row.reconciliationIssue, "gateway_timeout");
  delete proof.failure;
  collection.failWrite = true;
  assert.equal((await check("donor")).status, 503);
  assert.equal(row.state, "pending");
  assert.equal(row.reconciliationAction, "retry");
  assert.equal(row.reconciliationIssue, "database_update_failure");
  proof.status = "VALIDATED";
  assert.equal((await check("donor")).status, 200);
  assert.equal(row.state, "paid");
  assert.equal(row.reconciliationIssue, undefined);
  assert.equal(calls.filter(([, init]) => init.method === "POST").length, 1);
});

test("manual reconciliation and IPN compete for one credit", async (t) => {
  const { proof, check, notify, db, row } = await payment(t, true);
  proof.status = "VALIDATED";
  const results = await Promise.all([check("donor"), notify()]);
  assert.deepEqual(results.map((r) => r.status), [200, 200]);
  assert.equal(row.state, "paid");
  assert.equal((await fundingSummary(db, "sandbox")).totalPaidMinor, 10005);
});

test("only admins can inspect unresolved rows and trigger a gateway-only recheck", async (t) => {
  const { get, base, tranId, row, check, proof, actors } = await payment(t);
  row.state = "review";
  row.reconciliationIssue = "gateway_ambiguous_transaction";
  row.reconciliationAction = "review";
  const recheck = (authorization, body) => globalThis.fetch(base + "/reconciliation/" + tranId,
    { method: "POST", headers: { authorization }, body });
  for (const role of ["donor", "volunteer", ""]) {
    assert.equal((await get("/reconciliation", role)).status, role ? 403 : 401);
    assert.equal((await recheck(role)).status, role ? 403 : 401);
  }
  assert.equal((await check("admin")).status, 404);
  assert.equal((await recheck("admin", "paid")).status, 400);
  proof.failure = "http";
  assert.equal((await recheck("admin")).status, 503);
  const report = await (await get("/reconciliation?pageSize=1", "admin")).json();
  assert.equal(report.items[0].reconciliationIssue, "gateway_http_error");
  assert.equal(report.items[0].reconciliationHttpStatus, 502);
  assert.equal(report.items[0].state, "review");
  assert.equal(report.items[0].tranId, tranId);
  assert.equal(report.items[0].payerName, row.payerName);
  assert.doesNotMatch(JSON.stringify(report), /merchant|sessionKey|checkoutUrl|payerEmail|payerId|bankTranId|valId|fingerprint/i);
  delete proof.failure;
  assert.equal((await recheck("admin")).status, 200);
  assert.equal(row.state, "paid");
  assert.equal((await (await get("/reconciliation", "admin")).json()).total, 0);
  actors.admin.status = "blocked";
  assert.equal((await recheck("admin")).status, 403);
});

test("verified directory counts original payers and pages by date and transaction reference", async (t) => {
  const { rows, actors, get, db } = await fixture(t);
  const ids = [new ObjectId(), new ObjectId()];
  const paidAt = new Date("2026-12-01T01:00:00Z");
  for (let i = 1; i <= 12; i++) {
    rows.push({ payerId: ids[i % 2], payerName: i === 1 ? undefined : "Same name",
      tranId: String(i).padStart(30, "0"), amountMinor: 1000 * i, state: "paid", currency: "BDT",
      environment: "sandbox", paidAt: i === 2 ? new Date("2026-12-02T01:00:00Z") : paidAt,
      verifiedAt: paidAt, payerEmail: "private@example.invalid", sessionKey: "private", bankTranId: "private" });
  }
  for (const state of ["pending", "failed", "canceled", "risk_hold"])
    rows.push({ ...rows[0], tranId: state, state });
  rows.push({ ...rows[0], verifiedAt: undefined }, { ...rows[0], environment: "live" });
  rows.push({ ...rows[0], tranId: "non-bdt-transaction", currency: "USD" });
  const page = async (n) => (await get("?page=" + n)).json();
  const first = await page(1);
  const second = await page(2);
  const all = [...first.items, ...second.items];
  assert.equal(first.total, 12);
  assert.equal(first.totalPaidMinor, 78000);
  assert.equal(first.uniqueContributors, 2);
  assert.equal(first.items.length, 10);
  assert.equal(second.items.length, 2);
  assert.deepEqual(first.recent.map((item) => item.payerName),
    ["Same name", "Same name", "Same name", "Same name", "Same name"]);
  assert.deepEqual(second.recent, first.recent);
  assert.equal(new Set(all.map((item) => item.payerName)).size, 2);
  assert.equal(all.at(-1).payerName, "Community contributor");
  assert(all.every((item) => item.state === "paid"));
  const publicFields = ["amountMinor", "paidAt", "payerName", "state"].sort();
  assert(all.every((item) => Object.keys(item).sort().join() === publicFields.join()));
  assert(first.recent.every((item) => Object.keys(item).sort().join() === publicFields.join()));
  assert.doesNotMatch(JSON.stringify([first, second]), /private|payerId|payerEmail|phone|address|sessionKey|bankTranId|valId|tranId|verifiedAt|checkoutUrl|gateway/i);
  assert.deepEqual((await page(3)).items, []);
  assert.equal((await get("?page=0")).status, 400);
  assert.equal((await get("?pageSize=51")).status, 400);
  assert.equal((await get("?total=1")).status, 400);
  assert.equal((await get("/" + String(12).padStart(30, "0"))).status, 404);
  assert.equal((await get("", "")).status, 401);
  actors.volunteer.status = "blocked";
  assert.equal((await get("", "volunteer")).status, 403);
  assert.deepEqual(await fundingSummary(db, "sandbox"), { totalPaidMinor: 78000, total: 12, uniqueContributors: 2 });
});

test("missing payer identity preserves credit without inventing a contributor or exposing contact data", async (t) => {
  const { row, check, get } = await payment(t);
  await check("donor");
  delete row.payerId;
  row.payerName = "private@example.invalid";
  const result = await (await get("")).json();
  assert.equal(result.totalPaidMinor, 10005);
  assert.equal(result.uniqueContributors, 0);
  assert.equal(result.items[0].payerName, "Community contributor");
  assert.deepEqual(Object.keys(result.recent[0]).sort(), ["amountMinor", "paidAt", "payerName", "state"]);
  assert.equal(JSON.stringify(result).includes(row.tranId), false);
});
