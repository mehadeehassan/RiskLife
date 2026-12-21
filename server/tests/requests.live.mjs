/* global fetch, setTimeout, AbortSignal */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { readEnv } from "../src/config/env.ts";
import { createDatabase } from "../src/db/database.ts";

test("P09 to P11 live Atlas request lifecycle, soft cancellation and exact cleanup", async (t) => {
  const origin = "http://localhost:3000";
  const pool = createDatabase(readEnv());
  const db = await pool.connect();
  const users = db.collection("user");
  const emails = [
    "p09-owner-" + randomUUID() + "@example.invalid",
    "p09-donor-" + randomUUID() + "@example.invalid",
    "p09-admin-" + randomUUID() + "@example.invalid",
    "p09-volunteer-" + randomUUID() + "@example.invalid",
    "p10-competitor-" + randomUUID() + "@example.invalid",
  ];
  const password = randomUUID();
  t.after(async () => {
    try {
      const fixtures = await users
        .find({ email: { $in: emails } }, { projection: { _id: 1, email: 1 } })
        .toArray();
      const ids = fixtures.map((fixture) => fixture._id);
      await db.collection("donationRequests").deleteMany({
        requesterEmail: { $in: emails },
      });
      for (const fixture of fixtures) {
        await db.collection("session").deleteMany({ userId: fixture._id });
        await db.collection("account").deleteMany({ userId: fixture._id });
        await users.deleteOne({ _id: fixture._id, email: fixture.email });
      }
      assert.equal(
        await db.collection("donationRequests").countDocuments({ requesterEmail: { $in: emails } }),
        0,
      );
      assert.equal(await users.countDocuments({ email: { $in: emails } }), 0);
      if (ids.length) {
        assert.equal(await db.collection("session").countDocuments({ userId: { $in: ids } }), 0);
        assert.equal(await db.collection("account").countDocuments({ userId: { $in: ids } }), 0);
      }
    } finally {
      await pool.close();
    }
  });

  async function signup(email) {
    for (let attempt = 0; attempt < 2; attempt++) {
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
      if (response.status === 429 && attempt === 0) {
        const retryAfter = Number(response.headers.get("retry-after"));
        const delay = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 60;
        await new Promise((resolve) => setTimeout(resolve, delay * 1000 + 1000));
        continue;
      }
      assert.equal(response.status, 201);
      const cookie = response.headers
        .getSetCookie()
        .map((line) => line.split(";")[0])
        .join("; ");
      const tokenResponse = await fetch(origin + "/api/auth/token", { headers: { cookie } });
      assert.equal(tokenResponse.status, 200);
      return (await tokenResponse.json()).token;
    }
    throw new Error("Signup did not complete after the rate-limit window.");
  }

  const ownerToken = await signup(emails[0]);
  const donorToken = await signup(emails[1]);
  const adminToken = await signup(emails[2]);
  const volunteerToken = await signup(emails[3]);
  async function savePhone(token, phoneNumber) {
    const response = await fetch("http://localhost:4000/api/users/me", {
      method: "PATCH",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify({ phoneNumber }),
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  for (const [email, role] of [[emails[2], "admin"], [emails[3], "volunteer"]]) {
    const fixture = await users.findOne({ email });
    assert(fixture);
    await users.updateOne({ _id: fixture._id, email }, { $set: { role } });
  }
  const base = "http://localhost:4000/api/donation-requests";
  const body = {
    recipientName: "Live Test Recipient",
    districtId: "1",
    locationType: "upazila",
    upazilaId: "1",
    cityCorporationId: null,
    hospital: "Live Test Hospital",
    address: "Private live test address",
    bloodGroup: "A+",
    donationDate: "2030-01-01",
    donationTime: "12:00",
    message: "Private live test message",
    contactNumber: "+8801712345678",
  };
  async function createRequest(token, recipientName, overrides = {}) {
    const response = await fetch(base, {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify({ ...body, ...overrides, recipientName }),
    });
    assert.equal(response.status, 201);
    const result = await response.json();
    const row = await db.collection("donationRequests").findOne({
      requesterEmail: emails.find((email) => email === ownerEmailFor(token)),
      recipientName,
    });
    assert(row);
    return { result, row };
  }
  function ownerEmailFor(token) {
    if (token === ownerToken) return emails[0];
    if (token === donorToken) return emails[1];
    throw new Error("Unexpected test actor");
  }
  for (const token of [adminToken, volunteerToken]) {
    const denied = await fetch(base, {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(denied.status, 403);
  }
  const { result: createdBody, row: initialRow } = await createRequest(ownerToken, "Live Test Recipient");
  const requestId = initialRow._id;
  assert.equal(createdBody.status, "pending");
  assert.equal(createdBody.version, 1);

  async function metrics(token) {
    const response = await fetch("http://localhost:4000/api/dashboard/metrics", {
      headers: { authorization: "Bearer " + token }, signal: AbortSignal.timeout(10000),
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  const empty = await metrics(donorToken);
  assert.deepEqual(empty.recentActivity, []);
  assert.equal(empty.totalRequests + empty.totalAssigned, 0);
  const first = await metrics(ownerToken);
  assert.equal(first.totalRequests, 1);
  assert.equal(first.recentActivity.length, 1);
  assert.equal(first.recentActivity[0].at, initialRow.statusHistory[0].changedAt.toISOString());

  const publicList = await (await fetch(base)).json();
  assert(publicList.items.some((item) => item.id === requestId.toHexString()));
  assert(!Object.hasOwn(publicList.items.find((item) => item.id === requestId.toHexString()), "address"));
  assert(!Object.hasOwn(publicList.items.find((item) => item.id === requestId.toHexString()), "message"));
  assert(!Object.hasOwn(publicList.items.find((item) => item.id === requestId.toHexString()), "contactNumber"));
  assert(!Object.hasOwn(
    publicList.items.find((item) => item.id === requestId.toHexString()),
    "assignedDonorPhoneNumber",
  ));
  assert.equal(initialRow.contactNumber, "01712345678");
  const anonymousDetail = await fetch(base + "/" + requestId.toHexString());
  assert.equal(anonymousDetail.status, 200);
  const anonymousDetailBody = await anonymousDetail.json();
  assert.equal(anonymousDetailBody.contactNumber, undefined);
  assert.equal(anonymousDetailBody.assignedDonorPhoneNumber, undefined);
  const ownerDetail = await fetch(base + "/" + requestId.toHexString(), {
    headers: { authorization: "Bearer " + ownerToken },
  });
  assert.equal((await ownerDetail.json()).contactNumber, "01712345678");
  const management = await fetch(base + "/management?page=1&pageSize=50", {
    headers: { authorization: "Bearer " + adminToken },
  });
  assert.equal(management.status, 200);
  const managementBody = await management.json();
  const managedRow = managementBody.items.find((item) => item.id === requestId.toHexString());
  assert.equal(managedRow.contactNumber, "01712345678");
  assert.equal(
    managedRow.assignedDonorPhoneNumber,
    undefined,
  );
  const featured = await (await fetch(base + "/featured")).json();
  assert(featured.items.every((item) => !Object.hasOwn(item, "contactNumber")));
  assert(featured.items.every((item) => !Object.hasOwn(item, "assignedDonorPhoneNumber")));
  const { row: cityRequest } = await createRequest(ownerToken, "Live City Corporation Request", {
    districtId: "47",
    locationType: "cityCorporation",
    upazilaId: null,
    cityCorporationId: "4",
  });
  assert.equal(cityRequest.upazilaId, null);
  assert.equal(cityRequest.cityCorporationId, "4");
  const cityFeatured = await (await fetch(base + "/featured")).json();
  const cityFeaturedRequest = cityFeatured.items.find(
    (item) => item.cityCorporationId === "4",
  );
  assert(cityFeaturedRequest);
  assert.equal(cityFeaturedRequest.contactNumber, undefined);
  const cityFilter = await fetch(
    base + "?districtId=47&locationType=cityCorporation&cityCorporationId=4",
  );
  assert.equal(cityFilter.status, 200);
  assert(
    (await cityFilter.json()).items.some((item) => item.id === cityRequest._id.toHexString()),
  );
  const cityDetail = await fetch(base + "/" + cityRequest._id.toHexString());
  assert.equal(cityDetail.status, 200);
  const cityDetailBody = await cityDetail.json();
  assert.equal(cityDetailBody.locationType, "cityCorporation");
  assert.equal(cityDetailBody.cityCorporationId, "4");
  assert.equal(cityDetailBody.contactNumber, undefined);
  const cityEdited = await fetch(base + "/" + cityRequest._id.toHexString(), {
    method: "PATCH",
    headers: {
      authorization: "Bearer " + ownerToken,
      "content-type": "application/json",
      "if-match": "1",
    },
    body: JSON.stringify({
      districtId: "1",
      locationType: "upazila",
      upazilaId: "1",
      cityCorporationId: null,
    }),
  });
  assert.equal(cityEdited.status, 200);
  const cityEditedBody = await cityEdited.json();
  assert.equal(cityEditedBody.locationType, "upazila");
  assert.equal(cityEditedBody.upazilaId, "1");
  for (const status of ["done"]) {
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

  const missingPhoneClaim = await fetch(base + "/" + requestId.toHexString() + "/confirm", {
    method: "POST",
    headers: {
      authorization: "Bearer " + donorToken,
      "content-type": "application/json",
      "if-match": "2",
    },
    body: "{}",
  });
  assert.equal(missingPhoneClaim.status, 422);
  assert.match((await missingPhoneClaim.json()).error, /mobile number/i);
  assert.equal(
    (await db.collection("donationRequests").findOne({ _id: requestId })).status,
    "pending",
  );
  const injectedPhoneClaim = await fetch(base + "/" + requestId.toHexString() + "/confirm", {
    method: "POST",
    headers: {
      authorization: "Bearer " + donorToken,
      "content-type": "application/json",
      "if-match": "2",
    },
    body: JSON.stringify({ assignedDonorPhoneNumber: "01912345678" }),
  });
  assert.equal(injectedPhoneClaim.status, 400);
  assert.equal((await savePhone(donorToken, "+880 1712345678")).phoneNumber, "01712345678");

  const claimed = await fetch(base + "/" + requestId.toHexString() + "/confirm", {
    method: "POST",
    headers: { authorization: "Bearer " + donorToken, "content-type": "application/json", "if-match": "2" },
    body: "{}",
  });
  assert.equal(claimed.status, 200);
  const assignedDetail = await fetch(base + "/" + requestId.toHexString(), {
    headers: { authorization: "Bearer " + donorToken },
  });
  const assignedDetailBody = await assignedDetail.json();
  assert.equal(assignedDetailBody.contactNumber, "01712345678");
  assert.equal(assignedDetailBody.assignedDonorPhoneNumber, undefined);
  const requesterDetail = await fetch(base + "/" + requestId.toHexString(), {
    headers: { authorization: "Bearer " + ownerToken },
  });
  assert.equal((await requesterDetail.json()).assignedDonorPhoneNumber, "01712345678");
  const adminDonorDetail = await fetch(base + "/" + requestId.toHexString(), {
    headers: { authorization: "Bearer " + adminToken },
  });
  assert.equal((await adminDonorDetail.json()).assignedDonorPhoneNumber, "01712345678");
  await savePhone(donorToken, "01812345678");
  const snapshotDetail = await fetch(base + "/" + requestId.toHexString(), {
    headers: { authorization: "Bearer " + ownerToken },
  });
  assert.equal((await snapshotDetail.json()).assignedDonorPhoneNumber, "01712345678");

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
  const resolvedRow = await db.collection("donationRequests").findOne({ _id: requestId });
  assert.equal(resolvedRow.status, "canceled");
  assert.equal(resolvedRow.statusHistory.at(-1).fromStatus, "inprogress");
  assert.equal(resolvedRow.statusHistory.at(-1).toStatus, "canceled");

  const donation = await metrics(donorToken);
  assert.equal(donation.totalAssigned, 1);
  assert.equal(donation.assignedDonationCounts.canceled, 1);
  assert.equal(donation.totalRequests, 0);
  assert.deepEqual(donation.recentActivity.map((e) => e.status), ["canceled", "inprogress"]);
  assert(donation.recentActivity.every((event) => event.scope === "assigned" &&
    !("changedBy" in event) && !("requesterEmail" in event) && !("contactNumber" in event) &&
    !("phoneNumber" in event) && !("assignedDonorPhoneNumber" in event)));
  assert(donation.recentActivity[0].at > donation.recentActivity[1].at);
  const fixture = { _id: requestId, requesterEmail: emails[0] };
  const requests = db.collection("donationRequests");
  await requests.updateOne(fixture, { $unset: { assignedAt: "", resolvedAt: "" } });
  assert.deepEqual((await metrics(donorToken)).recentActivity, donation.recentActivity);
  await requests.updateOne(fixture, {
    $unset: { statusHistory: "" }, $set: { assignedAt: resolvedRow.assignedAt },
  });
  const legacy = await metrics(donorToken);
  assert.deepEqual(legacy.recentActivity, [donation.recentActivity[1]]);
  await requests.updateOne(fixture, { $set: {
    resolvedAt: resolvedRow.resolvedAt, statusHistory: resolvedRow.statusHistory,
  } });

  const { row: ownerPending } = await createRequest(ownerToken, "Live Owner Cancellation");
  const ownerCanceled = await fetch(base + "/" + ownerPending._id.toHexString() + "/status", {
    method: "PATCH",
    headers: { authorization: "Bearer " + ownerToken, "content-type": "application/json", "if-match": "1" },
    body: JSON.stringify({ status: "canceled" }),
  });
  assert.equal(ownerCanceled.status, 200);

  const competitor = await signup(emails[4]);
  await savePhone(competitor, "01912345678");
  const { row: race } = await createRequest(ownerToken, "P10 Concurrent Claim");
  const raceUrl = base + "/" + race._id;
  const attempts = await Promise.all([donorToken, competitor].map((token) =>
    fetch(raceUrl + "/confirm", {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json", "if-match": "1" },
      body: "{}",
    }),
  ));
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  const saved = await db.collection("donationRequests").findOne({ _id: race._id });
  assert.equal(saved.version, 2);
  assert.equal(saved.statusHistory.length, 2);
  assert(saved.assignedDonorEmail === emails[attempts[0].status === 200 ? 1 : 4]);
  assert.equal(
    saved.assignedDonorPhoneNumber,
    attempts[0].status === 200 ? "01812345678" : "01912345678",
  );
  const loser = attempts[0].status === 200 ? competitor : donorToken;
  const denied = await fetch(raceUrl, { headers: { authorization: "Bearer " + loser } });
  assert.equal(denied.status, 403);
  const staffDetail = await fetch(raceUrl, { headers: { authorization: "Bearer " + volunteerToken } });
  assert.equal(staffDetail.status, 200);
  const staff = await staffDetail.json();
  assert(
    !staff.assignedDonorEmail &&
      !staff.requesterEmail &&
      !staff.contactNumber &&
      !Object.hasOwn(staff, "assignedDonorPhoneNumber"),
  );

  const { row: otherOwnerPending } = await createRequest(donorToken, "Live Other Owner Request");
  const crossOwnerCancel = await fetch(base + "/" + otherOwnerPending._id.toHexString() + "/status", {
    method: "PATCH",
    headers: { authorization: "Bearer " + ownerToken, "content-type": "application/json", "if-match": "1" },
    body: JSON.stringify({ status: "canceled" }),
  });
  assert.equal(crossOwnerCancel.status, 403);
  const adminPendingCancel = await fetch(base + "/" + otherOwnerPending._id.toHexString() + "/status", {
    method: "PATCH",
    headers: { authorization: "Bearer " + adminToken, "content-type": "application/json", "if-match": "1" },
    body: JSON.stringify({ status: "canceled" }),
  });
  assert.equal(adminPendingCancel.status, 200);

  const { row: volunteerPending } = await createRequest(ownerToken, "Live Volunteer Denial");
  const volunteerPendingCancel = await fetch(base + "/" + volunteerPending._id.toHexString() + "/status", {
    method: "PATCH",
    headers: { authorization: "Bearer " + volunteerToken, "content-type": "application/json", "if-match": "1" },
    body: JSON.stringify({ status: "canceled" }),
  });
  assert.equal(volunteerPendingCancel.status, 403);

  const { row: adminClaimedRequest } = await createRequest(donorToken, "Live Admin In Progress Cancellation");
  const adminClaim = await fetch(base + "/" + adminClaimedRequest._id.toHexString() + "/confirm", {
    method: "POST",
    headers: { authorization: "Bearer " + adminToken, "content-type": "application/json", "if-match": "1" },
    body: "{}",
  });
  assert.equal(adminClaim.status, 200);
  const adminAssignedContact = await fetch(base + "/" + adminClaimedRequest._id.toHexString(), {
    headers: { authorization: "Bearer " + donorToken },
  });
  assert.equal((await adminAssignedContact.json()).assignedDonorPhoneNumber, null);
  const adminInProgressCancel = await fetch(base + "/" + adminClaimedRequest._id.toHexString() + "/status", {
    method: "PATCH",
    headers: { authorization: "Bearer " + adminToken, "content-type": "application/json", "if-match": "2" },
    body: JSON.stringify({ status: "canceled" }),
  });
  assert.equal(adminInProgressCancel.status, 200);

  const { row: concurrentPending } = await createRequest(ownerToken, "Live Concurrent Cancellation");
  const concurrentResponses = await Promise.all([
    fetch(base + "/" + concurrentPending._id.toHexString() + "/status", {
      method: "PATCH",
      headers: { authorization: "Bearer " + ownerToken, "content-type": "application/json", "if-match": "1" },
      body: JSON.stringify({ status: "canceled" }),
    }),
    fetch(base + "/" + concurrentPending._id.toHexString() + "/status", {
      method: "PATCH",
      headers: { authorization: "Bearer " + ownerToken, "content-type": "application/json", "if-match": "1" },
      body: JSON.stringify({ status: "canceled" }),
    }),
  ]);
  assert.deepEqual(concurrentResponses.map((response) => response.status).sort(), [200, 409]);

  const publicListAfterCancel = await (await fetch(base)).json();
  for (const canceledId of [ownerPending._id, otherOwnerPending._id, concurrentPending._id])
    assert(!publicListAfterCancel.items.some((item) => item.id === canceledId.toHexString()));
  const ownHistory = await fetch(base + "/my?page=1&pageSize=50&status=canceled", {
    headers: { authorization: "Bearer " + ownerToken },
  });
  assert.equal(ownHistory.status, 200);
  assert((await ownHistory.json()).items.some((item) => item.id === ownerPending._id.toHexString()));
  const deleted = await fetch(base + "/" + ownerPending._id.toHexString(), {
    method: "DELETE",
    headers: { authorization: "Bearer " + ownerToken, "if-match": "2" },
  });
  assert.equal(deleted.status, 404);
  const retained = await db.collection("donationRequests").findOne({ _id: ownerPending._id });
  assert.equal(retained.status, "canceled");
  assert.equal(retained.statusHistory.at(-1).toStatus, "canceled");
});
