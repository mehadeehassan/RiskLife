import { fixtureDb } from "./master-fixture.mjs";
/* global fetch, FormData, Blob, Response */
import { Buffer } from "node:buffer";
import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import sharp from "sharp";
import { createApp } from "../src/application.ts";
import { avatarRouter } from "../src/modules/uploads/avatar.ts";
import { usersRouter } from "../src/modules/uploads/users/profile.ts";

async function setup(t) {
  const secret = randomUUID();
  const origin = "http://localhost:3000";
  const id = new ObjectId();
  const user = {
    _id: id,
    name: "Original",
    email: "test@example.invalid",
    role: "donor",
    status: "active",
    privateField: true,
  };
  const db = {
    collection(name) {
      if (name !== "user") return fixtureDb.collection(name);
      return {
        findOneAndUpdate(filter, update, options) {
          if (!filter._id.equals(id)) return null;
          assert.deepEqual(filter, { _id: id, status: "active", role: "donor" });
          assert.equal(options.returnDocument, "after");
          assert.deepEqual(Object.keys(update), ["$set"]);
          return Object.assign(user, update.$set);
        },
      };
    },
  };
  const guard = (req, res, next) => {
    if (!req.headers.authorization) return res.sendStatus(401);
    req.actor = { id: req.headers.authorization, role: "donor" };
    next();
  };
  const image = "https://i.ibb.co/test/photo.webp";
  const send = async (_, { body }) => {
    const metadata = await sharp(Buffer.from(await body.get("image").arrayBuffer())).metadata();
    assert.deepEqual(
      [metadata.width, metadata.height, metadata.format, metadata.exif],
      [512, 512, "webp", undefined],
    );
    return Response.json({ success: true, data: { url: image } });
  };
  const app = createApp(
    origin,
    async () => {},
    undefined,
    avatarRouter(origin, secret, "mock", send, guard),
    usersRouter(db, guard, secret),
  );
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/api/";
  const authorization = id.toHexString();
  function patch(input, cookie = "", authenticated = true, actorId = authorization) {
    return fetch(base + "users/me", {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        cookie,
        ...(authenticated ? { authorization: actorId } : {}),
      },
      body: JSON.stringify(input),
    });
  }
  async function upload(actor = authorization) {
    const body = new FormData();
    const png = await sharp({ create: { width: 16, height: 8, channels: 3, background: "red" } })
      .withMetadata()
      .png()
      .toBuffer();
    body.set("image", new Blob([png], { type: "image/png" }), "test.png");
    const res = await fetch(base + "uploads/avatar", {
      method: "POST",
      headers: { origin, ...(actor ? { authorization: actor } : {}) },
      body,
    });
    assert.equal(res.status, 201);
    const cookie = res.headers.get("set-cookie");
    if (actor) assert.match(cookie, /Path=\/api\/users\/me/);
    return cookie.split(";")[0];
  }
  return { user, patch, upload, image };
}

test("profile denies anonymous, restricted, unknown and inconsistent changes before writing", async (t) => {
  const { user, patch } = await setup(t);
  assert.equal((await patch({ name: "Test" }, "", false)).status, 401);
  for (const key of [
    "email",
    "role",
    "status",
    "_id",
    "id",
    "userId",
    "createdAt",
    "updatedAt",
    "password",
    "session",
    "emailVerified",
    "other",
    "$set",
  ]) {
    assert.equal((await patch({ name: "Test", [key]: "other" })).status, 400, key);
  }
  for (const body of [
    {},
    [],
    { name: " " },
    { name: "a\nb" },
    { name: "x".repeat(101) },
    { name: 3 },
    { bloodGroup: "X+" },
    { bloodGroup: "A-" },
    { districtId: "1", upazilaId: "2" },
    { districtId: "2", upazilaId: "3" },
    { districtId: "1" },
    { upazilaId: "1" },
    { districtId: "99", upazilaId: "1" },
    { districtId: "2", upazilaId: "1" },
    { districtId: "1", upazilaId: "999" },
    { image: "https://example.invalid" },
  ]) {
    assert.equal((await patch(body)).status, 400);
  }
  assert.equal(user.updatedAt, undefined);
});

test("profile writes only self and returns safe fields", async (t) => {
  const { user, patch } = await setup(t);
  const response = await patch({
    name: " Test ",
    bloodGroup: "test0",
    districtId: "1",
    upazilaId: "1",
  });
  assert.equal(response.status, 200);
  const profile = await response.json();
  assert.equal(profile.name, "Test");
  assert.equal(profile.id, user._id.toHexString());
  assert.equal(profile.phoneNumber, null);
  assert.equal(profile.privateField, undefined);
  assert.equal(user.privateField, true);
  assert(user.updatedAt instanceof Date);
  assert.equal((await patch({ name: "Another" })).status, 200);
  assert.equal(user.bloodGroup, "A+");
});

test("profile normalizes mobile numbers and rejects invalid or cross-user writes", async (t) => {
  const { user, patch } = await setup(t);
  const added = await patch({ phoneNumber: "+880 1712345678" });
  assert.equal(added.status, 200);
  assert.equal((await added.json()).phoneNumber, "01712345678");
  assert.equal(user.phoneNumber, "01712345678");

  const updated = await patch({ phoneNumber: "880 1812345678" });
  assert.equal(updated.status, 200);
  assert.equal(user.phoneNumber, "01812345678");
  for (const phoneNumber of ["017123456", "01112345678", "+880 1212345678", 1712345678, null]) {
    assert.equal((await patch({ phoneNumber })).status, 400, String(phoneNumber));
    assert.equal(user.phoneNumber, "01812345678");
  }

  const otherActor = new ObjectId().toHexString();
  assert.equal((await patch({ name: "Other actor" }, "", true, otherActor)).status, 403);
  assert.equal(user.name, "Original");
  assert.equal((await patch({ userId: otherActor, phoneNumber: "01712345678" })).status, 400);
  assert.equal(user.phoneNumber, "01812345678");
});

test("profile photo proof requires matching purpose, user and URL with mocked ImgBB", async (t) => {
  const { user, upload, image, patch } = await setup(t);
  for (const actor of ["", new ObjectId().toHexString()]) {
    assert.equal((await patch({ image }, await upload(actor))).status, 400);
  }
  const proof = await upload();
  assert.equal((await patch({ image: image + "x" }, proof)).status, 400);
  assert.equal(user.image, undefined);
  const saved = await patch({ image }, proof);
  assert.equal(saved.status, 200);
  assert.match(saved.headers.get("set-cookie"), /risklife-avatar=;/);
  assert.equal(user.image, image);
});
