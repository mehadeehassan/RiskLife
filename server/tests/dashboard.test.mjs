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

async function setup(t, empty = false) {
  const calls = [];
  const db = {
    collection(name) {
      if (name === "funding") return {
        aggregate([match, group, summary]) {
          assert.deepEqual(match.$match, { environment: "sandbox", state: "paid", currency: "BDT", verifiedAt: { $type: "date" } });
          assert.equal(group.$group.amount.$sum, "$amountMinor");
          assert.equal(summary.$group.totalPaidMinor.$sum, "$amount");
          return { toArray: async () => [{ totalPaidMinor: 12345, uniqueContributors: 2, total: 3 }] };
        },
      };
      if (name === "user")
        return {
          countDocuments: async (filter) => {
            assert.deepEqual(filter, { role: "donor", status: "active" });
            return 7;
          },
        };
      return {
        aggregate(pipeline) {
          calls.push(pipeline);
          const match = pipeline[0].$match;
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
  app.use("/api/dashboard", dashboardMetricsRouter(db, guard));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  return {
    calls,
    get: (role, query = "") =>
      fetch(
        `http://127.0.0.1:${server.address().port}/api/dashboard/metrics${query}`,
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
    assert(!("recentActivity" in metrics));
    assert.equal(metrics.totalRequests, 10);
    assert.equal(metrics.totalPaidMinor, 12345);
    assert.equal(metrics.uniqueContributors, 2);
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

test("unrelated identities cannot override donor scope and empty history stays empty", async (t) => {
  const { get, calls } = await setup(t, true);
  assert.equal((await get("donor", "?userId=" + ids.admin)).status, 400);
  assert.equal(calls.length, 0);
  const metrics = await (await get("donor")).json();
  assert.equal(metrics.totalAssigned, 0);
  assert.equal(metrics.totalRequests, 0);
  assert.deepEqual(metrics.recentActivity, []);
});
