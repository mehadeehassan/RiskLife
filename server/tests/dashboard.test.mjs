/* global fetch */
import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import express from "express";
import { ObjectId } from "mongodb";
import { dashboardMetricsRouter } from "../src/modules/dashboard/metrics.ts";

const ids = {
  donor: new ObjectId(),
  admin: new ObjectId(),
  volunteer: new ObjectId(),
  outsider: new ObjectId(),
};

const actors = Object.fromEntries(
  Object.entries(ids).map(([role, id]) => [
    id.toHexString(),
    { id: id.toHexString(), role, status: "active" },
  ]),
);

function dayInDhaka(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}-${parts.find((part) => part.type === "day")?.value}`;
}

async function setup(t, {
  empty = false,
  environment = "sandbox",
  fundingConfigured = true,
  fundingResult = { totalPaidMinor: 12345, uniqueContributors: 2, total: 3 },
  activeDonorCount = 7,
} = {}) {
  const calls = [];
  let fundingQueries = 0;
  const db = {
    collection(name) {
      if (name === "funding") return {
        aggregate([match, group, summary]) {
          fundingQueries++;
          assert(fundingConfigured, "Funding aggregation must be skipped when funding is not configured.");
          assert.deepEqual(match.$match, { environment, state: "paid", currency: "BDT", verifiedAt: { $type: "date" } });
          assert.equal(group.$group.amount.$sum, "$amountMinor");
          assert.equal(summary.$group.totalPaidMinor.$sum, "$amount");
          return { toArray: async () => [fundingResult] };
        },
      };
      if (name === "user")
        return {
          countDocuments: async (filter) => {
            if (Object.keys(filter).length === 1 && filter.role === "donor")
              return activeDonorCount + 3;
            assert.deepEqual(filter, { role: "donor", status: "active" });
            return activeDonorCount;
          },
        };
      return {
        aggregate(pipeline) {
          calls.push(pipeline);
          const match = pipeline[0].$match;
          if (match.createdAt)
            return {
              toArray: async () => [
                { _id: dayInDhaka(), count: 2 },
                { _id: dayInDhaka(new Date(Date.now() - 86400000)), count: 1 },
              ],
            };
          if (empty || match.$or) return { toArray: async () => [] };
          if (match.assignedDonorId)
            return { toArray: async () => [{ _id: "done", count: 2 }, { _id: "inprogress", count: 1 }, { _id: "canceled", count: 3 }] };
          if (match.requesterId)
            return {
              toArray: async () => [
                {
                  statuses: [
                    { _id: "pending", count: 2 },
                    { _id: "done", count: 1 },
                  ],
                  dailyRequests: [{ _id: dayInDhaka(), count: 2 }],
                },
              ],
            };
          return {
            toArray: async () => [
              {
                statuses: [
                  { _id: "pending", count: 3 },
                  { _id: "inprogress", count: 2 },
                  { _id: "done", count: 4 },
                  { _id: "canceled", count: 1 },
                ],
                dailyRequests: [{ _id: dayInDhaka(), count: 2 }],
              },
            ],
          };
        },
      };
    },
  };
  const guard = (req, res, next) => {
    const actor = actors[req.headers.authorization ?? ""];
    if (!actor) return res.sendStatus(401);
    req.actor = actor;
    next();
  };
  const app = express();
  app.use("/api/dashboard", dashboardMetricsRouter(db, guard, fundingConfigured ? environment : undefined));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  return {
    calls,
    getFundingQueryCount: () => fundingQueries,
    get: (role, query = "") =>
      fetch(
        `http://127.0.0.1:${server.address().port}/api/dashboard/metrics${query}`,
        { headers: role ? { authorization: ids[role].toHexString() } : {} },
      ),
    getTrends: (role, query = "") =>
      fetch(
        `http://127.0.0.1:${server.address().port}/api/dashboard/request-trends${query}`,
        { headers: role ? { authorization: ids[role].toHexString() } : {} },
      ),
  };
}

test("dashboard metrics require active role authorization", async (t) => {
  const { get } = await setup(t);
  assert.equal((await get(null)).status, 401);
  assert.equal((await get("outsider")).status, 403);
  assert.equal((await get("donor", "?unknown=1")).status, 400);
});

test("admin request trends validate ranges and use Asia/Dhaka buckets", async (t) => {
  const { getTrends } = await setup(t);
  assert.equal((await getTrends("admin")).status, 400);
  assert.equal((await getTrends("volunteer", "?period=day&from=2026-01-01&to=2026-01-31")).status, 403);
  assert.equal((await getTrends("admin", "?period=year&from=2026-01-01&to=2026-01-31")).status, 400);
  assert.equal((await getTrends("admin", "?period=day&from=2026-01-31&to=2026-01-01")).status, 422);
  assert.equal((await getTrends("admin", "?period=day&from=2026-01-01&to=2027-12-31")).status, 422);

  const response = await getTrends(
    "admin",
    "?period=day&from=2026-12-20&to=2026-12-25",
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.equal(body.period, "day");
  assert.equal(body.from, "2026-12-20");
  assert.equal(body.to, "2026-12-25");
  assert.equal(body.items.length, 6);
  assert(body.items.every((item) =>
    /^\d{4}-\d{2}-\d{2}$/.test(item.date) &&
    Number.isSafeInteger(item.count) &&
    item.count >= 0
  ));
});

test("donor metrics are scoped to owned and assigned requests", async (t) => {
  const { get, calls } = await setup(t);
  const response = await get("donor");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const metrics = await response.json();
  assert.equal(metrics.role, "donor");
  assert.deepEqual(metrics.requestCounts, {
    pending: 2,
    inprogress: 0,
    done: 1,
    canceled: 0,
  });
  assert.equal(metrics.totalRequests, 3);
  assert.equal(metrics.totalAssigned, 6);
  assert.deepEqual(calls[2][0].$match, {
    deletedAt: null, $or: [{ requesterId: ids.donor }, { assignedDonorId: ids.donor }],
  });
  assert.deepEqual(metrics.assignedDonationCounts, {
    pending: 0,
    inprogress: 1,
    done: 2,
    canceled: 3,
  });
  assert.equal(metrics.dailyRequests.length, 30);
  assert.equal(metrics.dailyRequests.at(-1).date, dayInDhaka());
  assert.equal(metrics.dailyRequests.at(-1).count, 2);
  assert.deepEqual(calls[0][0].$match, { deletedAt: null, requesterId: ids.donor });
  assert.deepEqual(calls[1][0].$match, { deletedAt: null, assignedDonorId: ids.donor });
  assert.equal("activeDonors" in metrics, false);
});

test("staff receive real all-request totals and active donor counts", async (t) => {
  const { get, calls } = await setup(t);
  for (const role of ["admin", "volunteer"]) {
    const response = await get(role);
    assert.equal(response.status, 200);
    const metrics = await response.json();
    assert.equal(metrics.role, role);
    assert.equal(metrics.activeDonors, 7);
    assert.equal(metrics.totalDonors, 10);
    assert(!("recentActivity" in metrics));
    assert.equal(metrics.totalRequests, 10);
    assert.equal(metrics.totalPaidMinor, 12345);
    assert.equal(metrics.uniqueContributors, 2);
    assert.equal(metrics.fundingAvailable, true);
    assert.equal(metrics.fundingEnvironment, "sandbox");
    assert.doesNotMatch(JSON.stringify(metrics), /email|phone|contact|payerId/i);
    assert.deepEqual(metrics.requestCounts, {
      pending: 3,
      inprogress: 2,
      done: 4,
      canceled: 1,
    });
    assert.equal(metrics.dailyRequests.length, 30);
  }
  assert.deepEqual(calls[0][0].$match, { deletedAt: null });
});

test("staff funding totals use the configured environment and unavailable is not zero", async (t) => {
  const live = await setup(t, { environment: "live", fundingResult: {
    totalPaidMinor: 9087, uniqueContributors: 1, total: 2,
  } });
  for (const role of ["admin", "volunteer"]) {
    const metrics = await (await live.get(role)).json();
    assert.equal(metrics.fundingAvailable, true);
    assert.equal(metrics.fundingEnvironment, "live");
    assert.equal(metrics.totalPaidMinor, 9087);
    assert.equal(metrics.uniqueContributors, 1);
  }
  assert.equal(live.getFundingQueryCount(), 2);

  const unavailable = await setup(t, {
    fundingConfigured: false,
    activeDonorCount: 0,
    fundingResult: { totalPaidMinor: 999999, uniqueContributors: 9, total: 9 },
  });
  for (const role of ["admin", "volunteer"]) {
    const response = await unavailable.get(role);
    assert.equal(response.status, 200);
    const metrics = await response.json();
    assert.equal(metrics.activeDonors, 0);
    assert.equal(metrics.totalPaidMinor, null);
    assert.equal(metrics.uniqueContributors, null);
    assert.equal(metrics.fundingEnvironment, null);
    assert.equal(metrics.fundingAvailable, false);
  }
  assert.equal(unavailable.getFundingQueryCount(), 0);

  const zero = await setup(t, {
    fundingResult: { totalPaidMinor: 0, uniqueContributors: 0, total: 0 },
    activeDonorCount: 0,
  });
  const zeroMetrics = await (await zero.get("admin")).json();
  assert.equal(zeroMetrics.fundingAvailable, true);
  assert.equal(zeroMetrics.totalPaidMinor, 0);
  assert.equal(zeroMetrics.uniqueContributors, 0);
  assert.equal(zeroMetrics.activeDonors, 0);
});

test("unrelated identities cannot override donor scope and empty history stays empty", async (t) => {
  const { get, calls } = await setup(t, { empty: true });
  assert.equal((await get("donor", "?userId=" + ids.admin)).status, 400);
  assert.equal(calls.length, 0);
  const metrics = await (await get("donor")).json();
  assert.equal(metrics.totalAssigned, 0);
  assert.equal(metrics.totalRequests, 0);
  assert.deepEqual(metrics.recentActivity, []);
  assert.equal(metrics.activeDonors, undefined);
  assert.equal(metrics.fundingAvailable, undefined);
  assert.equal(metrics.totalPaidMinor, undefined);
});
