/* global fetch */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { readEnv } from "../src/config/env.ts";
import { createDatabase } from "../src/db/database.ts";

test("P09 live Atlas create, edit, atomic claim and exact cleanup", async (t) => {
  const origin = "http://localhost:3000";
  const pool = createDatabase(readEnv());
  const db = await pool.connect();
  const users = db.collection("user");
  const emails = [
    "p09-owner-" + randomUUID() + "@example.invalid",
    "p09-donor-" + randomUUID() + "@example.invalid",
    "p09-admin-" + randomUUID() + "@example.invalid",
    "p09-volunteer-" + randomUUID() + "@example.invalid",
  ];
  const password = randomUUID();
  let requestId;
  t.after(async () => {
    try {
      if (requestId) await db.collection("donationRequests").deleteMany({ _id: requestId });
      for (const email of emails) {
        const fixture = await users.findOne({ email });
        if (fixture) {
          await db.collection("session").deleteMany({ userId: fixture._id });
          await db.collection("account").deleteMany({ userId: fixture._id });
          await users.deleteOne({ _id: fixture._id, email });
        }
      }
    } finally {
      await pool.close();
    }
  });

  async function signup(email) {
    const response = await fetch(origin + "/api/auth/sign-up/email", {
      method: "POST",
      redirect: "manual",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({
        name: "P09 Live Test",
        email,
        password,
        districtId: "1",
        upazilaId: "1",
        bloodGroup: "A+",
      }),
    });
    assert.equal(response.status, 201);
    const cookie = response.headers
      .getSetCookie()
      .map((line) => line.split(";")[0])
      .join("; ");
    const tokenResponse = await fetch(origin + "/api/auth/token", { headers: { cookie } });
    assert.equal(tokenResponse.status, 200);
    return (await tokenResponse.json()).token;
  }

  const ownerToken = await signup(emails[0]);
  const donorToken = await signup(emails[1]);
  const adminToken = await signup(emails[2]);
  const volunteerToken = await signup(emails[3]);
  for (const [email, role] of [[emails[2], "admin"], [emails[3], "volunteer"]]) {
    const fixture = await users.findOne({ email });
    assert(fixture);
    await users.updateOne({ _id: fixture._id, email }, { $set: { role } });
  }
  const base = "http://localhost:4000/api/donation-requests";
  const body = {
    recipientName: "Live Test Recipient",
    districtId: "1",
    upazilaId: "1",
    hospital: "Live Test Hospital",
    address: "Private live test address",
    bloodGroup: "A+",
    donationDate: "2030-01-01",
    donationTime: "12:00",
    message: "Private live test message",
  };
  for (const token of [adminToken, volunteerToken]) {
    const denied = await fetch(base, {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(denied.status, 403);
  }
  const created = await fetch(base, {
    method: "POST",
    headers: { authorization: "Bearer " + ownerToken, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.equal(created.status, 201);
  const createdBody = await created.json();
  requestId = await db.collection("donationRequests").findOne({ requesterName: "P09 Live Test", recipientName: "Live Test Recipient" }).then((row) => row?._id);
  assert(requestId);
  assert.equal(createdBody.status, "pending");
  assert.equal(createdBody.version, 1);

  const publicList = await (await fetch(base)).json();
  assert(publicList.items.some((item) => item.id === requestId.toHexString()));
  assert(!Object.hasOwn(publicList.items.find((item) => item.id === requestId.toHexString()), "address"));
  assert(!Object.hasOwn(publicList.items.find((item) => item.id === requestId.toHexString()), "message"));
  for (const status of ["done", "canceled"]) {
    const pendingResolve = await fetch(base + "/" + requestId.toHexString() + "/status", {
      method: "PATCH",
      headers: { authorization: "Bearer " + adminToken, "content-type": "application/json", "if-match": "1" },
      body: JSON.stringify({ status }),
    });
    assert.equal(pendingResolve.status, 409);
  }

  const edited = await fetch(base + "/" + requestId.toHexString(), {
    method: "PATCH",
    headers: { authorization: "Bearer " + ownerToken, "content-type": "application/json", "if-match": "1" },
    body: JSON.stringify({ recipientName: "Live Test Recipient Updated" }),
  });
  assert.equal(edited.status, 200);
  const editedBody = await edited.json();
  assert.equal(editedBody.version, 2);

  const ownClaim = await fetch(base + "/" + requestId.toHexString() + "/confirm", {
    method: "POST",
    headers: { authorization: "Bearer " + ownerToken, "content-type": "application/json", "if-match": "2" },
    body: "{}",
  });
  assert.equal(ownClaim.status, 403);

  const claimed = await fetch(base + "/" + requestId.toHexString() + "/confirm", {
    method: "POST",
    headers: { authorization: "Bearer " + donorToken, "content-type": "application/json", "if-match": "2" },
    body: "{}",
  });
  assert.equal(claimed.status, 200);

  const replay = await fetch(base + "/" + requestId.toHexString() + "/confirm", {
    method: "POST",
    headers: { authorization: "Bearer " + donorToken, "content-type": "application/json", "if-match": "2" },
    body: "{}",
  });
  assert.equal(replay.status, 409);

  const resolved = await fetch(base + "/" + requestId.toHexString() + "/status", {
    method: "PATCH",
    headers: { authorization: "Bearer " + volunteerToken, "content-type": "application/json", "if-match": "3" },
    body: JSON.stringify({ status: "canceled" }),
  });
  assert.equal(resolved.status, 200);
});
