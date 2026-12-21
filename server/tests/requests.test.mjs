import assert from "node:assert/strict";
/* global fetch */
import test from "node:test";
import { once } from "node:events";
import express from "express";
import { ObjectId } from "mongodb";
import { requestsRouter } from "../src/modules/requests/requests.ts";
import { fixtureDb } from "./master-fixture.mjs";

const rows = [];

const db = {
  collection(name) {
    if (name === "donationRequests") {
      return {
        find(query) {
          let list = rows.filter((row) =>
            Object.entries(query).every(([key, value]) => {
              if (key === "status" || key === "visibility" || key === "deletedAt")
                return row[key] === value;
              if (key === "requesterId") return row.requesterId?.equals(value);
              if (key === "bloodGroup" || key === "districtId" || key === "upazilaId")
                return row[key] === value;
              return true;
            }),
          );
          const cursor = {
            sort() {
              return cursor;
            },
            skip(n) {
              list = list.slice(n);
              return cursor;
            },
            limit(n) {
              list = list.slice(0, n);
              return cursor;
            },
            toArray: async () => list,
          };
          return cursor;
        },
        findOne(query) {
          return rows.find((row) => row._id.equals(query._id));
        },
        countDocuments(query) {
          return rows.filter((row) =>
            Object.entries(query).every(([key, value]) =>
              key === "requesterId" ? row.requesterId?.equals(value) : row[key] === value,
            ),
          ).length;
        },
        insertOne(row) {
          const withId = { ...row, _id: new ObjectId() };
          rows.push(withId);
          return { insertedId: withId._id };
        },
        findOneAndUpdate(query, update) {
          const row = rows.find((item) => item._id.equals(query._id));
          if (!row || row.status !== query.status || row.version !== query.version) return null;
          Object.assign(row, update.$set);
          row.version += update.$inc.version;
          return row;
        },
        deleteOne(query) {
          const index = rows.findIndex((row) => row._id.equals(query._id) && row.version === query.version);
          if (index < 0) return { deletedCount: 0 };
          rows.splice(index, 1);
          return { deletedCount: 1 };
        },
      };
    }
    return fixtureDb.collection(name);
  },
};

async function setup(t) {
  const actors = {
    donor: {
      id: new ObjectId().toHexString(),
      role: "donor",
      status: "active",
      name: "Test Donor",
      email: "donor@example.invalid",
    },
    admin: {
      id: new ObjectId().toHexString(),
      role: "admin",
      status: "active",
      name: "Test Admin",
      email: "admin@example.invalid",
    },
    volunteer: {
      id: new ObjectId().toHexString(),
      role: "volunteer",
      status: "active",
      name: "Test Volunteer",
      email: "volunteer@example.invalid",
    },
  };
  const guard = (req, res, next) => {
    const id = req.headers.authorization?.replace(/^Bearer /, "");
    if (!id) return res.status(401).json({ error: "Unauthorized" });
    const actor = Object.values(actors).find((value) => value.id === id);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });
    req.actor = actor;
    next();
  };
  const app = express();
  app.use("/api/donation-requests", requestsRouter(db, guard));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/api/donation-requests";
  return { base, actors };
}

test("donor create, public privacy, ownership and invalid fields", async (t) => {
  rows.length = 0;
  const { base, actors } = await setup(t);
  const body = {
    recipientName: "Recipient",
    districtId: "1",
    upazilaId: "1",
    hospital: "Test Hospital",
    address: "Private address",
    bloodGroup: "A+",
    donationDate: "2030-01-01",
    donationTime: "12:00",
    message: "Private request message",
  };
  const anon = await fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.equal(anon.status, 401);
  const denied = await fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + actors.volunteer.id },
    body: JSON.stringify(body),
  });
  assert.equal(denied.status, 403);
  const adminDenied = await fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + actors.admin.id },
    body: JSON.stringify(body),
  });
  assert.equal(adminDenied.status, 403);
  const invalid = await fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + actors.donor.id },
    body: JSON.stringify({ ...body, districtId: "1", upazilaId: "2", requesterId: "inject" }),
  });
  assert.equal(invalid.status, 422);
  const created = await fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + actors.donor.id },
    body: JSON.stringify(body),
  });
  assert.equal(created.status, 201);
  const detail = await created.json();
  assert.equal(detail.status, "pending");
  assert.equal(detail.requesterName, "Test Donor");
  const listing = await (await fetch(base)).json();
  assert.equal(listing.items.length, 1);
  assert.equal(listing.items[0].address, undefined);
  assert.equal(listing.items[0].message, undefined);
  assert.equal(listing.items[0].requesterEmail, undefined);
});

test("ownership, status authorization and atomic claim", async (t) => {
  rows.length = 0;
  const { base, actors } = await setup(t);
  const now = new Date();
  const row = {
    _id: new ObjectId(),
    requesterId: new ObjectId(actors.donor.id),
    requesterName: "Owner",
    requesterEmail: "owner@example.invalid",
    recipientName: "Recipient",
    districtId: "1",
    upazilaId: "1",
    hospital: "Hospital",
    address: "Address",
    bloodGroup: "A+",
    neededAt: new Date(now.getTime() + 86400000),
    donationDate: "2030-01-01",
    donationTime: "12:00",
    message: "Message",
    status: "pending",
    visibility: "public",
    assignedDonorId: null,
    version: 1,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  rows.push(row);
  const otherId = new ObjectId().toHexString();
  const patch = await fetch(base + "/" + row._id.toHexString(), {
    method: "PATCH",
    headers: { "content-type": "application/json", authorization: "Bearer " + otherId, "if-match": "1" },
    body: JSON.stringify({ recipientName: "Changed" }),
  });
  assert.equal(patch.status, 401);
  const adminPatch = await fetch(base + "/" + row._id.toHexString(), {
    method: "PATCH",
    headers: { "content-type": "application/json", authorization: "Bearer " + actors.admin.id, "if-match": "1" },
    body: JSON.stringify({ recipientName: "Admin edit" }),
  });
  assert.equal(adminPatch.status, 200);
  const claim = await fetch(base + "/" + row._id.toHexString() + "/confirm", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + actors.admin.id, "if-match": "1" },
    body: "{}",
  });
  assert.equal(claim.status, 409);
  const status = await fetch(base + "/" + row._id.toHexString() + "/status", {
    method: "PATCH",
    headers: { "content-type": "application/json", authorization: "Bearer " + actors.volunteer.id, "if-match": "1" },
    body: JSON.stringify({ status: "done" }),
  });
  assert.equal(status.status, 409);
});

test("only one simultaneous claim update can win", async () => {
  rows.length = 0;
  const row = {
    _id: new ObjectId(),
    requesterId: new ObjectId(),
    status: "pending",
    visibility: "public",
    deletedAt: null,
    assignedDonorId: null,
    neededAt: new Date(Date.now() + 86400000),
    version: 1,
  };
  rows.push(row);
  const collection = db.collection("donationRequests");
  const actorA = new ObjectId();
  const actorB = new ObjectId();
  const now = new Date();
  async function claim(actor) {
    return collection.findOneAndUpdate(
      { _id: row._id, status: "pending", assignedDonorId: null, requesterId: { $ne: actor }, neededAt: { $gt: now }, version: 1 },
      { $set: { status: "inprogress", assignedDonorId: actor, assignedAt: now }, $inc: { version: 1 } },
    );
  }
  const results = await Promise.all([claim(actorA), claim(actorB)]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(row.status, "inprogress");
});

test("status lifecycle rejects pending transitions and permits only inprogress resolution", async (t) => {
  rows.length = 0;
  const { base, actors } = await setup(t);
  const now = new Date();
  const ownerId = new ObjectId(actors.donor.id);
  const assignedId = new ObjectId(actors.donor.id);
  const pending = {
    _id: new ObjectId(),
    requesterId: ownerId,
    requesterName: "Owner",
    requesterEmail: "owner@example.invalid",
    recipientName: "Recipient",
    districtId: "1",
    upazilaId: "1",
    hospital: "Hospital",
    address: "Address",
    bloodGroup: "A+",
    neededAt: new Date(now.getTime() + 86400000),
    status: "pending",
    visibility: "public",
    assignedDonorId: null,
    version: 1,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  rows.push(pending);
  for (const status of ["done", "canceled"]) {
    const response = await fetch(base + "/" + pending._id.toHexString() + "/status", {
      method: "PATCH",
      headers: { "content-type": "application/json", authorization: "Bearer " + actors.admin.id, "if-match": "1" },
      body: JSON.stringify({ status }),
    });
    assert.equal(response.status, 409);
  }

  pending.status = "inprogress";
  pending.assignedDonorId = assignedId;
  pending.version = 2;
  for (const [actor, status, expected] of [
    [actors.donor, "done", 200],
    [actors.admin, "canceled", 200],
    [actors.volunteer, "done", 200],
  ]) {
    const response = await fetch(base + "/" + pending._id.toHexString() + "/status", {
      method: "PATCH",
      headers: { "content-type": "application/json", authorization: "Bearer " + actor.id, "if-match": String(pending.version) },
      body: JSON.stringify({ status }),
    });
    assert.equal(response.status, expected);
    pending.status = "inprogress";
  }

  const otherDonor = new ObjectId();
  pending.assignedDonorId = assignedId;
  pending.status = "inprogress";
  pending.version++;
  const donorDenied = await fetch(base + "/" + pending._id.toHexString() + "/status", {
    method: "PATCH",
    headers: { "content-type": "application/json", authorization: "Bearer " + otherDonor.toHexString(), "if-match": String(pending.version) },
    body: JSON.stringify({ status: "done" }),
  });
  assert.equal(donorDenied.status, 401);
});
