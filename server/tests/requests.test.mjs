import assert from "node:assert/strict";
/* global fetch */
import test from "node:test";
import { once } from "node:events";
import express from "express";
import { ObjectId } from "mongodb";
import { requestsRouter } from "../src/modules/requests/requests.ts";
import { fixtureDb } from "./master-fixture.mjs";

const rows = [];
const actorUsers = new Map();

function matches(row, query) {
  return Object.entries(query).every(([key, expected]) => {
    if (key === "$or") return expected.some((part) => matches(row, part));
    const actual = row[key];
    if (expected instanceof RegExp) return typeof actual === "string" && expected.test(actual);
    if (expected && typeof expected === "object" && !(expected instanceof ObjectId) && !(expected instanceof Date)) {
      if (Object.hasOwn(expected, "$ne")) {
        const value = expected.$ne;
        return actual instanceof ObjectId && value instanceof ObjectId
          ? !actual.equals(value)
          : actual !== value;
      }
      if (Object.hasOwn(expected, "$exists")) return (actual !== undefined) === expected.$exists;
      if (Object.hasOwn(expected, "$gt")) return actual > expected.$gt;
    }
    if (actual instanceof ObjectId && expected instanceof ObjectId) return actual.equals(expected);
    return actual === expected;
  });
}

const db = {
  collection(name) {
    if (name === "user") {
      return {
        findOne(query) {
          return actorUsers.get(query._id.toHexString()) ?? null;
        },
        find(query) {
          const ids = query._id?.$in;
          const list = ids
            ? ids.map((id) => actorUsers.get(id.toHexString())).filter(Boolean)
            : [];
          const cursor = {
            sort() { return cursor; },
            skip(n) { list.splice(0, n); return cursor; },
            limit(n) { list.splice(n); return cursor; },
            toArray: async () => list,
          };
          return cursor;
        },
      };
    }
    if (name === "donationRequests") {
      return {
        find(query) {
          let list = rows.filter((row) => matches(row, query));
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
          return rows.find((row) => matches(row, query));
        },
        countDocuments(query) {
          return rows.filter((row) => matches(row, query)).length;
        },
        insertOne(row) {
          const withId = { ...row, _id: new ObjectId() };
          rows.push(withId);
          return { insertedId: withId._id };
        },
        findOneAndUpdate(query, update) {
          const row = rows.find((item) => matches(item, query));
          if (!row) return null;
          if (Array.isArray(update)) {
            const fields = update[0].$set;
            const historyEvent = fields.statusHistory.$concatArrays[1][0];
            const values = Object.fromEntries(
              Object.entries(fields).filter(([key]) => key !== "version" && key !== "statusHistory"),
            );
            for (const [key, value] of Object.entries(values)) {
              row[key] =
                value && typeof value === "object" && Object.hasOwn(value, "$literal")
                  ? value.$literal
                  : value;
            }
            row.version += 1;
            row.statusHistory = [...(Array.isArray(row.statusHistory) ? row.statusHistory : []), historyEvent];
          } else {
            Object.assign(row, update.$set);
            for (const [key, value] of Object.entries(update.$inc ?? {})) row[key] += value;
            for (const [key, value] of Object.entries(update.$push ?? {})) (row[key] ??= []).push(value);
          }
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
      phoneNumber: "01712345678",
    },
    admin: {
      id: new ObjectId().toHexString(),
      role: "admin",
      status: "active",
      name: "Test Admin",
      email: "admin@example.invalid",
      phoneNumber: null,
    },
    volunteer: {
      id: new ObjectId().toHexString(),
      role: "volunteer",
      status: "active",
      name: "Test Volunteer",
      email: "volunteer@example.invalid",
      phoneNumber: null,
    },
    otherDonor: {
      id: new ObjectId().toHexString(),
      role: "donor",
      status: "active",
      name: "Other Donor",
      email: "other@example.invalid",
      phoneNumber: "01812345678",
    },
    stranger: {
      id: new ObjectId().toHexString(),
      role: "donor",
      status: "active",
      name: "Stranger",
      email: "stranger@example.invalid",
      phoneNumber: "01912345678",
    },
  };
  actorUsers.clear();
  for (const actor of Object.values(actors))
    actorUsers.set(actor.id, { ...actor, _id: new ObjectId(actor.id) });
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
    locationType: "upazila",
    upazilaId: "1",
    cityCorporationId: null,
    hospital: "Test Hospital",
    address: "Private address",
    bloodGroup: "A+",
    donationDate: "2030-01-01",
    donationTime: "12:00",
    neededAt: "2030-01-01T06:00:00.000Z",
    message: "Private request message",
    contactNumber: "+880 1712345678",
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
  const missingContact = await fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + actors.donor.id },
    body: JSON.stringify({ ...body, contactNumber: undefined }),
  });
  assert.equal(missingContact.status, 422);
  const invalidContact = await fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + actors.donor.id },
    body: JSON.stringify({ ...body, contactNumber: "01212345678" }),
  });
  assert.equal(invalidContact.status, 422);
  assert.match((await invalidContact.json()).fields.contactNumber, /01XXXXXXXXX/);
  const malformedContact = await fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + actors.donor.id },
    body: JSON.stringify({ ...body, contactNumber: "017123\n45678" }),
  });
  assert.equal(malformedContact.status, 422);
  const adminCreated = await fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + actors.admin.id },
    body: JSON.stringify(body),
  });
  assert.equal(adminCreated.status, 201);
  assert.equal((await adminCreated.json()).requesterName, actors.admin.name);
  const mismatchedSchedule = await fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + actors.donor.id },
    body: JSON.stringify({ ...body, neededAt: "2030-01-01T07:00:00.000Z" }),
  });
  assert.equal(mismatchedSchedule.status, 422);
  assert.match((await mismatchedSchedule.json()).fields.neededAt, /match Bangladesh local time/);
  for (const invalidSchedule of [
    { ...body, donationDate: undefined },
    { ...body, donationTime: undefined },
    { ...body, donationDate: "2030-02-30" },
    { ...body, donationDate: "2000-01-01" },
  ]) {
    const response = await fetch(base, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + actors.donor.id },
      body: JSON.stringify(invalidSchedule),
    });
    assert.equal(response.status, 422);
  }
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
  assert.equal(detail.neededAt, "2030-01-01T06:00:00.000Z");
  assert(rows.at(-1).neededAt instanceof Date);
  assert.equal(rows.at(-1).neededAt.toISOString(), detail.neededAt);
  assert.equal(detail.contactNumber, "01712345678");
  assert.equal(rows.at(-1).contactNumber, "01712345678");
  assert.equal(rows.at(-1).statusHistory[0].fromStatus, null);
  assert.equal(rows.at(-1).statusHistory[0].toStatus, "pending");
  rows.at(-1).assignedDonorPhoneNumber = "01812345678";
  const listing = await (await fetch(base)).json();
  assert(listing.items.length >= 1);
  for (const item of listing.items) {
    assert.equal(item.address, undefined);
    assert.equal(item.message, undefined);
    assert.equal(item.requesterEmail, undefined);
    assert.equal(item.contactNumber, undefined);
  }
  assert.equal(listing.items[0].assignedDonorPhoneNumber, undefined);
  const districtOnly = await fetch(base + "?districtId=1");
  assert.equal(districtOnly.status, 200);
  assert((await districtOnly.json()).items.length >= 1);
  const publicDetail = await fetch(base + "/" + detail.id);
  assert.equal(publicDetail.status, 200);
  const publicDetailBody = await publicDetail.json();
  assert.equal(publicDetailBody.contactNumber, undefined);
  assert.equal(publicDetailBody.assignedDonorPhoneNumber, undefined);
  const otherDonorDetail = await fetch(base + "/" + detail.id, {
    headers: { authorization: "Bearer " + actors.otherDonor.id },
  });
  assert.equal(otherDonorDetail.status, 200);
  assert.equal((await otherDonorDetail.json()).contactNumber, undefined);
  const featuredBeforeClaim = await (await fetch(base + "/featured")).json();
  const featuredRequest = featuredBeforeClaim.items.find((item) => item.id === detail.id);
  assert.equal(featuredRequest.recipientName, body.recipientName);
  assert.equal(featuredRequest.status, "pending");
  assert.equal(featuredRequest.contactNumber, undefined);
  assert.equal(featuredRequest.assignedDonorPhoneNumber, undefined);
  const ownerDetail = await fetch(base + "/" + detail.id, {
    headers: { authorization: "Bearer " + actors.donor.id },
  });
  assert.equal((await ownerDetail.json()).contactNumber, "01712345678");
  const createdRow = rows.at(-1);
  createdRow.status = "inprogress";
  createdRow.assignedDonorId = new ObjectId(actors.otherDonor.id);
  const strangerDetail = await fetch(base + "/" + detail.id, {
    headers: { authorization: "Bearer " + actors.stranger.id },
  });
  assert.equal(strangerDetail.status, 403);
  const assignedDetail = await fetch(base + "/" + detail.id, {
    headers: { authorization: "Bearer " + actors.otherDonor.id },
  });
  assert.equal((await assignedDetail.json()).contactNumber, "01712345678");
  const volunteerDetail = await fetch(base + "/" + detail.id, {
    headers: { authorization: "Bearer " + actors.volunteer.id },
  });
  assert.equal((await volunteerDetail.json()).contactNumber, undefined);
  const management = await fetch(base + "/management?page=1&pageSize=10", {
    headers: { authorization: "Bearer " + actors.admin.id },
  });
  assert.equal((await management.json()).items[0].contactNumber, "01712345678");
  const volunteerManagement = await fetch(base + "/management?page=1&pageSize=10", {
    headers: { authorization: "Bearer " + actors.volunteer.id },
  });
  assert.equal((await volunteerManagement.json()).items[0].contactNumber, undefined);
  const featured = await (await fetch(base + "/featured")).json();
  assert(featured.items.every((item) => !Object.hasOwn(item, "contactNumber")));
});

test("legacy local-only request payloads still use Bangladesh-time conversion", async (t) => {
  rows.length = 0;
  const { base, actors } = await setup(t);
  const body = {
    recipientName: "Legacy Recipient",
    districtId: "1",
    locationType: "upazila",
    upazilaId: "1",
    cityCorporationId: null,
    hospital: "Test Hospital",
    address: "Private address",
    bloodGroup: "A+",
    donationDate: "2030-01-01",
    donationTime: "22:00",
    message: "Private request message",
    contactNumber: "01712345678",
  };
  const response = await fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + actors.donor.id },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).neededAt, "2030-01-01T16:00:00.000Z");
  assert.equal(rows.at(-1).neededAt.toISOString(), "2030-01-01T16:00:00.000Z");
});

test("city corporation locations are validated separately from upazilas and filter correctly", async (t) => {
  rows.length = 0;
  const { base, actors } = await setup(t);
  const body = {
    recipientName: "City Recipient",
    districtId: "1",
    locationType: "cityCorporation",
    upazilaId: null,
    cityCorporationId: "1",
    hospital: "City Hospital",
    address: "Private address",
    bloodGroup: "A+",
    donationDate: "2030-01-01",
    donationTime: "12:00",
    message: "City request",
    contactNumber: "01712345678",
  };
  const mismatch = await fetch(base, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + actors.donor.id,
    },
    body: JSON.stringify({ ...body, districtId: "47" }),
  });
  assert.equal(mismatch.status, 422);

  const created = await fetch(base, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + actors.donor.id,
    },
    body: JSON.stringify(body),
  });
  assert.equal(created.status, 201);
  const result = await created.json();
  assert.equal(result.locationType, "cityCorporation");
  assert.equal(result.upazilaId, null);
  assert.equal(result.cityCorporationId, "1");
  assert.equal(rows[0].upazilaId, null);
  assert.equal(rows[0].cityCorporationId, "1");

  const cityFilter = await fetch(
    base + "?districtId=1&locationType=cityCorporation&cityCorporationId=1",
  );
  assert.equal(cityFilter.status, 200);
  assert.equal((await cityFilter.json()).items[0].id, result.id);
  const upazilaFilter = await fetch(base + "?districtId=1&locationType=upazila");
  assert.equal(upazilaFilter.status, 200);
  assert.equal((await upazilaFilter.json()).items.length, 0);
  assert.equal(
    (await fetch(base + "?districtId=1&cityCorporationId=1")).status,
    400,
  );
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
    locationType: "upazila",
    upazilaId: "1",
    cityCorporationId: null,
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

test("one claim wins, snapshots the actor and limits contact access to participants and admin", async (t) => {
  rows.length = 0;
  const { base, actors } = await setup(t);
  const owner = actors.donor;
  const row = {
    _id: new ObjectId(), requesterId: new ObjectId(owner.id),
    requesterName: owner.name, requesterEmail: owner.email,
    assignedDonorId: null, deletedAt: null, status: "pending", version: 1,
    visibility: "private", neededAt: new Date(Date.now() + 86400000),
  };
  rows.push(row);
  const path = base + "/" + row._id;
  const headers = (actor) => actor ? { authorization: "Bearer " + actor.id } : {};
  const detail = (actor) => fetch(path, { headers: headers(actor) });
  const claim = (actor, body = {}) => fetch(path + "/confirm", {
    method: "POST", body: JSON.stringify(body),
    headers: { ...headers(actor), "content-type": "application/json", "if-match": "1" },
  });
  assert.equal((await detail(actors.stranger)).status, 403);
  row.visibility = "public";
  assert.equal((await claim()).status, 401);
  assert.equal((await claim(owner)).status, 403);
  const ownerPhone = owner.phoneNumber;
  owner.phoneNumber = null;
  assert.equal((await claim(owner)).status, 403);
  owner.phoneNumber = ownerPhone;
  assert.equal((await claim(actors.volunteer)).status, 403);
  actors.stranger.status = "blocked";
  assert.equal((await claim(actors.stranger)).status, 403);
  actors.stranger.status = "active";
  assert.equal((await claim(actors.otherDonor, { assignedDonorEmail: owner.email })).status, 400);
  assert.equal(
    (await claim(actors.otherDonor, { assignedDonorPhoneNumber: owner.phoneNumber })).status,
    400,
  );
  const otherDonorPhone = actors.otherDonor.phoneNumber;
  actors.otherDonor.phoneNumber = null;
  assert.equal((await claim(actors.otherDonor)).status, 200);
  assert.equal(row.status, "inprogress");
  assert.equal(row.assignedDonorPhoneNumber, null);
  row.status = "pending";
  row.assignedDonorId = null;
  row.assignedDonorName = undefined;
  row.assignedDonorEmail = undefined;
  row.assignedDonorPhoneNumber = undefined;
  row.statusHistory = [];
  row.version = 1;
  assert.equal(row.version, 1);
  actors.otherDonor.phoneNumber = otherDonorPhone;
  assert.equal(row.version, 1);
  const donors = [actors.otherDonor, actors.stranger];
  const responses = await Promise.all(donors.map((actor) => claim(actor)));
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const index = responses.findIndex((r) => r.status === 200);
  const winner = donors[index];
  assert.equal((await responses[1-index].json()).code, "CLAIM_CONFLICT");
  assert.equal(row.status, "inprogress");
  assert.equal(row.version, 2);
  assert.equal(row.statusHistory.length, 1);
  assert(row.statusHistory[0].changedBy.equals(winner.id));
  assert(row.assignedDonorId.equals(winner.id));
  assert.equal(row.assignedDonorName, winner.name);
  assert.equal(row.assignedDonorEmail, winner.email);
  assert.equal(row.assignedDonorPhoneNumber, winner.phoneNumber);
  for (const actor of [owner, actors.admin]) {
    const body = await (await detail(actor)).json();
    assert.equal(body.assignedDonorEmail, winner.email);
    assert.equal(body.assignedDonorName, winner.name);
    assert.equal(body.assignedDonorPhoneNumber, winner.phoneNumber);
  }
  const assigned = await (await detail(winner)).json();
  assert.equal(assigned.requesterEmail, owner.email);
  assert.equal(assigned.requesterName, owner.name);
  assert.equal(assigned.contactNumber, undefined);
  assert.equal(assigned.assignedDonorPhoneNumber, undefined);
  assert.equal((await detail(donors[1-index])).status, 403);
  assert.equal((await detail()).status, 401);
  const volunteer = await (await detail(actors.volunteer)).json();
  for (const field of ["requesterName", "requesterEmail", "assignedDonorName", "assignedDonorEmail",
    "assignedDonorId", "assignedDonorPhoneNumber", "contactNumber"]) assert(!Object.hasOwn(volunteer, field));
  const winnerProfile = actorUsers.get(winner.id);
  actorUsers.set(winner.id, { ...winnerProfile, phoneNumber: "01312345678" });
  const snapshotDetail = await (await detail(owner)).json();
  assert.equal(snapshotDetail.assignedDonorPhoneNumber, winner.phoneNumber);
  actorUsers.set(winner.id, winnerProfile);

  const legacy = {
    ...row,
    _id: new ObjectId(),
    assignedDonorId: new ObjectId(owner.id),
    assignedDonorName: owner.name,
    assignedDonorEmail: owner.email,
    requesterId: new ObjectId(owner.id),
  };
  delete legacy.assignedDonorPhoneNumber;
  rows.push(legacy);
  const legacyDetail = await (await fetch(base + "/" + legacy._id.toHexString(), {
    headers: headers(owner),
  })).json();
  assert.equal(legacyDetail.assignedDonorPhoneNumber, owner.phoneNumber);
  const history = (actor) => fetch(base + "/my?scope=assigned", { headers: headers(actor) });
  assert.equal((await (await history(winner)).json()).total, 1);
  assert.equal((await (await history(donors[1-index])).json()).total, 0);
  assert.equal((await fetch(base + "/my?scope=other", { headers: headers(owner) })).status, 400);
});

test("soft delete authorizes owner/admin, rejects stale and volunteer, and hides deleted rows", async (t) => {
  rows.length = 0;
  const { base, actors } = await setup(t);
  const row = {
    _id: new ObjectId(),
    requesterId: new ObjectId(actors.donor.id),
    requesterName: actors.donor.name,
    requesterEmail: actors.donor.email,
    recipientName: "Delete Test",
    bloodGroup: "A+",
    districtId: "1",
    locationType: "upazila",
    upazilaId: "1",
    hospital: "Test",
    address: "Address",
    neededAt: new Date(Date.now() + 86400000),
    status: "done",
    deletedAt: null,
    version: 3,
  };
  rows.push(row);
  const url = `${base}/${row._id.toHexString()}`;
  const headers = (actor, version = row.version) => ({
    authorization: `Bearer ${actor.id}`,
    "if-match": String(version),
  });
  assert.equal((await fetch(url, { method: "DELETE", headers: headers(actors.volunteer) })).status, 403);
  assert.equal((await fetch(url, { method: "DELETE", headers: headers(actors.stranger) })).status, 403);
  assert.equal((await fetch(url, { method: "DELETE", headers: headers(actors.donor, 2) })).status, 409);
  assert.equal((await fetch(url, { method: "DELETE", headers: headers(actors.donor) })).status, 200);
  assert(row.deletedAt instanceof Date);
  assert(row.deletedBy.equals(actors.donor.id));
  assert.equal(row.version, 4);
  assert.equal((await fetch(base + "/management", { headers: { authorization: "Bearer " + actors.admin.id } })).status, 200);
  const management = await (await fetch(base + "/management", {
    headers: { authorization: "Bearer " + actors.admin.id },
  })).json();
  assert.equal(management.items.some((item) => item.id === row._id.toHexString()), false);
  assert.equal((await fetch(base + "/" + row._id.toHexString(), {
    headers: { authorization: "Bearer " + actors.admin.id },
  })).status, 404);

  const adminRow = {
    ...row,
    _id: new ObjectId(),
    status: "pending",
    deletedAt: null,
    version: 1,
  };
  delete adminRow.deletedBy;
  rows.push(adminRow);
  const deleted = await fetch(`${base}/${adminRow._id.toHexString()}`, {
    method: "DELETE",
    headers: headers(actors.admin, 1),
  });
  assert.equal(deleted.status, 200);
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
  for (const [status, expected] of [["done", 409], ["canceled", 200]]) {
    const response = await fetch(base + "/" + pending._id.toHexString() + "/status", {
      method: "PATCH",
      headers: { "content-type": "application/json", authorization: "Bearer " + actors.admin.id, "if-match": "1" },
      body: JSON.stringify({ status }),
    });
    assert.equal(response.status, expected);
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

test("soft cancellation is authorized, versioned, retained and terminal", async (t) => {
  rows.length = 0;
  const { base, actors } = await setup(t);
  const now = new Date();
  function addRequest(requesterId, overrides = {}) {
    const row = {
      _id: new ObjectId(),
      requesterId,
      requesterName: "Original requester",
      requesterEmail: "original@example.invalid",
      recipientName: "Original recipient",
      districtId: "1",
      upazilaId: "1",
      hospital: "Original hospital",
      address: "Original private address",
      bloodGroup: "A+",
      neededAt: new Date(now.getTime() + 86400000),
      message: "Original private message",
      status: "pending",
      visibility: "public",
      assignedDonorId: null,
      version: 1,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
    rows.push(row);
    return row;
  }
  async function changeStatus(row, actor, status, expectedVersion = row.version) {
    return fetch(base + "/" + row._id.toHexString() + "/status", {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + actor.id,
        "if-match": String(expectedVersion),
      },
      body: JSON.stringify({ status }),
    });
  }

  const ownerId = new ObjectId(actors.donor.id);
  const pending = addRequest(ownerId);
  const canceled = await changeStatus(pending, actors.donor, "canceled");
  assert.equal(canceled.status, 200);
  assert.equal(pending.status, "canceled");
  assert.equal(pending.version, 2);
  assert.equal(pending.recipientName, "Original recipient");
  assert.equal(pending.address, "Original private address");
  assert.equal(pending.message, "Original private message");
  assert.equal(pending.statusHistory.length, 1);
  assert.equal(pending.statusHistory[0].fromStatus, "pending");
  assert.equal(pending.statusHistory[0].toStatus, "canceled");

  const otherPending = addRequest(new ObjectId());
  const otherOwner = await changeStatus(otherPending, actors.donor, "canceled");
  assert.equal(otherOwner.status, 403);
  assert.equal(otherPending.status, "pending");

  const adminPending = addRequest(new ObjectId());
  assert.equal((await changeStatus(adminPending, actors.admin, "canceled")).status, 200);

  const volunteerPending = addRequest(new ObjectId());
  assert.equal((await changeStatus(volunteerPending, actors.volunteer, "canceled")).status, 403);
  assert.equal(volunteerPending.status, "pending");

  const adminInProgress = addRequest(new ObjectId(), {
    status: "inprogress",
    assignedDonorId: ownerId,
  });
  assert.equal((await changeStatus(adminInProgress, actors.admin, "canceled")).status, 200);

  const assignedDonorInProgress = addRequest(new ObjectId(), {
    status: "inprogress",
    assignedDonorId: ownerId,
  });
  assert.equal((await changeStatus(assignedDonorInProgress, actors.donor, "canceled")).status, 200);

  const requesterInProgress = addRequest(ownerId, {
    status: "inprogress",
    assignedDonorId: new ObjectId(),
  });
  assert.equal((await changeStatus(requesterInProgress, actors.donor, "canceled")).status, 200);

  const terminal = addRequest(ownerId, { status: "canceled" });
  assert.equal((await changeStatus(terminal, actors.donor, "done")).status, 409);
  assert.equal((await changeStatus(terminal, actors.admin, "canceled")).status, 409);
  const terminalClaim = await fetch(base + "/" + terminal._id.toHexString() + "/confirm", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + actors.admin.id,
      "if-match": "1",
    },
    body: "{}",
  });
  assert.equal(terminalClaim.status, 409);

  const concurrent = addRequest(ownerId);
  const results = await Promise.all([
    changeStatus(concurrent, actors.donor, "canceled"),
    changeStatus(concurrent, actors.donor, "canceled"),
  ]);
  assert.deepEqual(results.map((response) => response.status).sort(), [200, 409]);
  assert.equal(concurrent.version, 2);
  assert.equal(concurrent.statusHistory.length, 1);

  const publicList = await (await fetch(base)).json();
  assert(!publicList.items.some((item) => item.id === pending._id.toHexString()));
  const featured = await (await fetch(base + "/featured")).json();
  assert(!featured.items.some((item) => item.id === pending._id.toHexString()));
  const ownHistory = await fetch(base + "/my?page=1&pageSize=50", {
    headers: { authorization: "Bearer " + actors.donor.id },
  });
  assert.equal(ownHistory.status, 200);
  const historyBody = await ownHistory.json();
  assert(historyBody.items.some((item) => item.id === pending._id.toHexString() && item.status === "canceled"));

  const hardDelete = await fetch(base + "/" + pending._id.toHexString(), {
    method: "DELETE",
    headers: { authorization: "Bearer " + actors.donor.id, "if-match": "2" },
  });
  assert.equal(hardDelete.status, 200);
  assert(pending.deletedAt instanceof Date);
  assert(rows.some((row) => row._id.equals(pending._id)));
});

test("donor history validates pagination, scope, filters and strips contacts", async (t) => {
  rows.length = 0;
  const { base, actors } = await setup(t);
  const history = (query, actor = actors.donor) => fetch(base + "/my?" + query, {
    headers: { authorization: "Bearer " + actor.id },
  });
  for (const query of ["page=0", "page=1.5", "pageSize=51", "limit=-1", "status=other",
    "page=1&page=2", "scope=created", "requesterId=" + actors.stranger.id]) {
    assert.equal((await history(query)).status, 400);
  }
  for (const actor of [actors.volunteer, actors.admin])
    assert.equal((await history("", actor)).status, 403);
  for (const status of ["done", "pending", "done"]) {
    rows.push({
      _id: new ObjectId(), requesterId: new ObjectId(actors.donor.id),
      assignedDonorId: status === "done" ? new ObjectId(actors.otherDonor.id) : null,
      status, deletedAt: null, assignedAt: new Date(), requesterName: actors.donor.name,
      requesterEmail: actors.donor.email, assignedDonorEmail: actors.otherDonor.email,
      contactNumber: "private",
    });
  }
  const created = await (await history("status=done&page=2&pageSize=1")).json();
  assert.deepEqual([created.page, created.pageSize, created.total, created.items.length], [2, 1, 2, 1]);
  assert.equal(created.items[0].status, "done");
  const assigned = await (await history("scope=assigned", actors.otherDonor)).json();
  assert.equal(assigned.total, 2);
  assert(assigned.items.every((item) => item.assignedAt && item.requesterName === actors.donor.name));
  for (const item of [...created.items, ...assigned.items]) {
    for (const key of ["contactNumber", "requesterEmail", "assignedDonorEmail", "assignedDonorId"])
      assert(!Object.hasOwn(item, key));
  }
  for (const query of ["", "scope=assigned"])
    assert.equal((await (await history(query, actors.stranger)).json()).total, 0);
});

test("staff queue combines literal search, active choices, status and pagination across owners", async (t) => {
  rows.length = 0;
  const { base, actors } = await setup(t);
  const queue = (actor, query = "") => fetch(base + "/management?" + query, {
    headers: actor ? { authorization: "Bearer " + actor.id } : {},
  });
  const row = {
    recipientName: "Recipient", hospital: "Central (East)", status: "pending",
    deletedAt: null, districtId: "1", bloodGroup: "A+", requesterEmail: "private",
    assignedDonorPhoneNumber: "private", contactNumber: "private", message: "private",
  };
  for (const fields of [
    {}, { hospital: "Clinic", recipientName: "East patient" }, { districtId: "3" },
    { bloodGroup: "B-" }, { deletedAt: new Date() }, { status: "done" },
    { status: "canceled" }, { status: "inprogress" },
  ]) rows.push({ ...row, _id: new ObjectId(), requesterId: new ObjectId(), ...fields });

  assert.equal((await queue()).status, 401);
  assert.equal((await queue(actors.donor)).status, 403);
  for (const staff of [actors.volunteer, actors.admin]) {
    const filter = "status=pending&bloodGroup=A%2B&districtId=1&q=EAST&pageSize=1";
    const first = await (await queue(staff, filter)).json();
    const second = await (await queue(staff, filter + "&page=2")).json();
    assert.equal(first.total, 2);
    assert.equal(first.items.length, 1);
    assert.equal(second.page, 2);
    assert.equal(second.pageSize, 1);
    assert.notEqual(second.items[0].id, first.items[0].id);
    assert.equal(first.items[0].assignedDonorPhoneNumber, undefined);
    assert.equal(first.items[0].requesterEmail, undefined);
    if (staff === actors.volunteer) assert(!JSON.stringify(first).includes("private"));
    for (const status of ["pending", "inprogress", "done", "canceled"]) {
      const result = await (await queue(staff, "status=" + status)).json();
      assert.equal(result.total, status === "pending" ? 4 : 1);
      assert(result.items.every((item) => item.status === status));
    }
    assert.equal((await (await queue(staff, "q=.*")).json()).total, 0);
    assert.equal((await (await queue(staff, "q=(East)")).json()).total, 6);
  }
  for (const invalid of ["page=-1", "pageSize=51", "status=open", "q=a&q=b", "q=%00",
    "districtId=2", "bloodGroup=A-", "requesterId=1", "q=" + "x".repeat(81)]) {
    assert.equal((await queue(actors.volunteer, invalid)).status, 400, invalid);
  }
});

test("donor info is role-scoped in my and management, with batched legacy fallback", async (t) => {
  rows.length = 0;
  const { base, actors } = await setup(t);
  const ownerId = new ObjectId(actors.donor.id);
  const donorId = new ObjectId(actors.otherDonor.id);
  const snapshot = {
    _id: new ObjectId(),
    requesterId: ownerId,
    requesterName: actors.donor.name,
    requesterEmail: actors.donor.email,
    recipientName: "Snapshot",
    bloodGroup: "A+",
    districtId: "1",
    locationType: "upazila",
    upazilaId: "1",
    hospital: "Test",
    address: "Address",
    neededAt: new Date(Date.now() + 86400000),
    status: "inprogress",
    deletedAt: null,
    assignedDonorId: donorId,
    assignedDonorName: "Snapshot Donor",
    assignedDonorEmail: "snapshot@example.invalid",
    assignedDonorPhoneNumber: null,
    version: 1,
    createdAt: new Date(),
  };
  const legacy = {
    ...snapshot,
    _id: new ObjectId(),
    recipientName: "Legacy",
  };
  delete legacy.assignedDonorName;
  delete legacy.assignedDonorEmail;
  delete legacy.assignedDonorPhoneNumber;
  rows.push(snapshot, legacy);
  const own = await (await fetch(base + "/my?page=1&pageSize=50", {
    headers: { authorization: "Bearer " + actors.donor.id },
  })).json();
  const snapshotItem = own.items.find((item) => item.id === snapshot._id.toHexString());
  const legacyItem = own.items.find((item) => item.id === legacy._id.toHexString());
  assert.equal(snapshotItem.assignedDonorName, "Snapshot Donor");
  assert.equal(snapshotItem.assignedDonorEmail, "snapshot@example.invalid");
  assert.equal(snapshotItem.assignedDonorPhoneNumber, null);
  assert.equal(legacyItem.assignedDonorName, actors.otherDonor.name);
  assert.equal(legacyItem.assignedDonorEmail, actors.otherDonor.email);
  assert.equal(legacyItem.assignedDonorPhoneNumber, actors.otherDonor.phoneNumber);

  const adminQueue = await (await fetch(base + "/management?page=1&pageSize=50", {
    headers: { authorization: "Bearer " + actors.admin.id },
  })).json();
  assert(adminQueue.items.find((item) => item.id === snapshot._id.toHexString())?.assignedDonorEmail);
  const volunteerQueue = await (await fetch(base + "/management?page=1&pageSize=50", {
    headers: { authorization: "Bearer " + actors.volunteer.id },
  })).json();
  for (const field of ["assignedDonorName", "assignedDonorEmail", "assignedDonorPhoneNumber", "assignedDonorId"])
    assert(!Object.hasOwn(volunteerQueue.items.find((item) => item.id === snapshot._id.toHexString()) ?? {}, field));
});

test("staff writes enforce ownership boundaries, strict payloads and stale versions", async (t) => {
  rows.length = 0;
  const { base, actors } = await setup(t);
  const row = {
    _id: new ObjectId(), requesterId: new ObjectId(actors.donor.id), deletedAt: null,
    status: "pending", version: 1, districtId: "1", upazilaId: "1", bloodGroup: "A+",
    recipientName: "Patient", hospital: "Clinic", address: "Address", message: "Request",
    neededAt: new Date(Date.now() + 86400000),
  };
  rows.push(row);
  const write = (actor, body, suffix = "", version = "1", id = row._id) =>
    fetch(base + "/" + id + suffix, {
      method: "PATCH",
      headers: { authorization: "Bearer " + actor.id, "content-type": "application/json", "if-match": version },
      body: JSON.stringify(body),
    });
  const done = { status: "done" };
  const { admin, volunteer, stranger } = actors;
  assert.equal((await write(volunteer, { hospital: "Other" })).status, 403);
  assert.equal((await write(stranger, { hospital: "Other" })).status, 403);
  assert.equal((await fetch(base + "/" + row._id, {
    method: "DELETE", headers: { authorization: "Bearer " + volunteer.id },
  })).status, 403);
  assert.equal((await write(admin, {}, "", "1", "bad")).status, 400);
  assert.equal((await write(admin, done, "/status", "1", new ObjectId())).status, 404);
  assert.equal((await write(admin, done, "/status", '"1')).status, 400);
  assert.equal((await write(admin, {})).status, 400);
  for (const fields of [{ requesterId: admin.id }, { hospital: null }, { version: 5 }, done])
    assert.equal((await write(admin, fields)).status, 422);
  assert.equal((await write(volunteer, { status: "invalid" }, "/status")).status, 422);
  assert.equal((await write(volunteer, { ...done, requesterId: volunteer.id }, "/status")).status, 400);
  assert.equal((await write(admin, done, "/status")).status, 409);
  assert.equal((await write(admin, { hospital: "Updated" })).status, 200);
  assert.equal((await write(admin, { hospital: "Stale" })).status, 409);
  assert.equal(row.hospital, "Updated");
  assert(row.requesterId.equals(actors.donor.id));
  row.status = "inprogress";
  assert.equal((await write(stranger, done, "/status", "2")).status, 403);
  assert.equal((await write(volunteer, done, "/status", "2")).status, 200);
  assert.equal((await write(admin, { status: "canceled" }, "/status", "2")).status, 409);
  assert.equal(row.status, "done");
  assert.equal(row.statusHistory.length, 1);
});
