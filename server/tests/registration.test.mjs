import { fixtureDb } from "./master-fixture.mjs";
/* global fetch, Response, FormData, Blob */
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import express from "express";
import sharp from "sharp";
import { registration } from "../src/auth/registration.ts";
import { avatarRouter } from "../src/modules/uploads/avatar.ts";
import { errorHandler } from "../src/middleware/error-handler.ts";

const origin = "http://localhost:3000";
const secret = randomUUID();
const key = randomUUID();
const photo = "https://i.ibb.co/abc/avatar.webp";
const valid = {
  name: "Test Donor",
  email: "DONOR@example.org",
  password: randomUUID(),
  districtId: "1",
  upazilaId: "1",
  bloodGroup: "AB+",
};

async function fixture(t, send, apiKey = key) {
  const app = express();
  const received = [];
  app.use("/api/uploads", avatarRouter(origin, secret, apiKey, send));
  app.post(
    "/api/auth/sign-up/email",
    express.json(),
    registration(fixtureDb, { secret }, origin, async ({ body }) => {
      received.push(body);
      if (body.email === "duplicate@example.org")
        return Response.json({ code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" }, { status: 422 });
      return Response.json(
        { user: body, token: secret },
        { headers: { "set-cookie": "session=test; HttpOnly" } },
      );
    }),
  );
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port + "/api/";
  return {
    received,
    register: (input, cookie = "") =>
      fetch(base + "auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin, cookie },
        body: JSON.stringify(input),
      }),
    upload: (bytes, type = "image/png") => {
      const form = new FormData();
      form.set("image", new Blob([new Uint8Array(bytes)], { type }), "donor.png");
      return fetch(base + "uploads/avatar", { method: "POST", headers: { origin }, body: form });
    },
  };
}

test("invalid fields, permissions and forged avatar URLs never reach signup", async (t) => {
  const { register, received } = await fixture(t);
  for (const extra of [
    { name: undefined },
    { name: " " },
    { email: "invalid" },
    { password: undefined },
    { password: "weak" },
    { bloodGroup: "Z+" },
    { bloodGroup: "A-" },
    { districtId: "1", upazilaId: "2" },
    { districtId: "2", upazilaId: "3" },
    { districtId: "999" },
    { upazilaId: "999" },
    { districtId: "2" },
    { role: "admin" },
    { role: "volunteer" },
    { role: "donor" },
    { status: "active" },
    { status: "blocked" },
    { image: "https://example.org/a" },
    { image: photo },
    { emailVerified: true },
  ]) {
    assert.equal((await register({ ...valid, ...extra })).status, 400);
  }
  assert.equal(received.length, 0);
});

test("signup normalizes email, preserves session cookie, hides password and reports duplicate", async (t) => {
  const { register, received } = await fixture(t);
  const r = await register(valid);
  assert.equal(r.status, 201);
  assert.deepEqual(await r.json(), { success: true });
  assert.match(r.headers.get("set-cookie"), /HttpOnly/);
  assert.equal(received[0].email, "donor@example.org");
  assert.equal(Object.hasOwn(received[0], "role"), false);
  assert.equal(Object.hasOwn(received[0], "status"), false);
  assert.equal(received[0].bloodGroup, "AB+");
  const codeSignup = await register({ ...valid, email: "code@example.org", bloodGroup: "test0" });
  assert.equal(codeSignup.status, 201);
  assert.equal(received[1].bloodGroup, "A+");
  const duplicate = await register({ ...valid, email: "duplicate@example.org" });
  assert.equal(duplicate.status, 422);
  assert.match((await duplicate.json()).message, /already/);
});

const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: "red" } })
  .png()
  .toBuffer();

test("real decoding with mocked ImgBB, signed cookie binds the upload to its URL", async (t) => {
  const { upload, register } = await fixture(t, async (url, { body }) => {
    assert.equal(url, "https://api.imgbb.com/1/upload");
    assert.equal(body.get("key"), key);
    assert.equal(body.get("image").type, "image/webp");
    return Response.json({ success: true, data: { url: photo, delete_url: key } });
  });
  const r = await upload(png);
  assert.equal(r.status, 201);
  assert.deepEqual(await r.json(), { url: photo });
  const cookie = r.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly/);
  const proof = cookie.split(";")[0];
  assert.equal((await register({ ...valid, image: photo + "x" }, proof)).status, 400);
  assert.equal((await register({ ...valid, image: photo }, proof + "x")).status, 400);
  assert.equal((await register({ ...valid, image: photo }, proof)).status, 201);
});

test("wrong MIME, corrupt image and oversized file rejected before provider", async (t) => {
  const { upload } = await fixture(t, () => assert.fail());
  assert.equal((await upload(png, "text/plain")).status, 400);
  assert.equal((await upload([0, 1, 2])).status, 400);
  assert.equal((await upload(2 * 1024 * 1024 + 1)).status, 413);
});

test("missing configuration, provider errors and unsafe hosts fail safely", async (t) => {
  const disabled = await fixture(t, () => assert.fail(), "");
  assert.equal((await disabled.upload(png)).status, 503);
  for (const send of [
    async () => {
      throw Error(key);
    },
    async () => Response.json({ success: true, data: { url: "https://other.invalid/x/y" } }),
  ]) {
    const { upload } = await fixture(t, send);
    const r = await upload(png);
    assert.equal(r.status, 502);
    assert.equal((await r.text()).includes(key), false);
  }
});

test("JPEG and WebP supported, oversized dimensions and spoofed MIME rejected", async (t) => {
  const { upload } = await fixture(t, async () =>
    Response.json({ success: true, data: { url: photo } }),
  );
  assert.equal((await upload(await sharp(png).jpeg().toBuffer(), "image/jpeg")).status, 201);
  assert.equal((await upload(await sharp(png).webp().toBuffer(), "image/webp")).status, 201);
  assert.equal((await upload(png, "image/jpeg")).status, 400);
  const oversized = await sharp(png).resize(4097, 1, { fit: "fill" }).png().toBuffer();
  const separate = await fixture(t, () => assert.fail());
  assert.equal((await separate.upload(oversized)).status, 400);
});

test("upload failures classify timeouts, HTTP errors and malformed replies without leaking secrets", async (t) => {
  const logs = [];
  t.mock.method(globalThis.console, "warn", (line) => logs.push(JSON.parse(line)));
  for (const [send, status, category, upstream] of [
    [
      async () => {
        throw new TypeError(key, {
          cause: Object.assign(new Error(secret), { code: "UND_ERR_CONNECT_TIMEOUT" }),
        });
      },
      504,
      "connect_timeout",
      null,
    ],
    [
      async () => {
        throw Object.assign(new Error(key), { name: "TimeoutError" });
      },
      504,
      "provider_timeout",
      null,
    ],
    [async () => new Response(key, { status: 403 }), 502, "provider_http", 403],
    [async () => new Response(key, { status: 503 }), 503, "provider_http", 503],
    [async () => new Response("not json"), 502, "invalid_response", 200],
  ]) {
    const { upload } = await fixture(t, send);
    const response = await upload(png);
    assert.equal(response.status, status);
    const body = await response.json();
    assert.equal(body.code, "AVATAR_" + category.toUpperCase());
    const log = logs.at(-1);
    assert.equal(log.category, category);
    assert.equal(log.requestId, response.headers.get("x-request-id"));
    assert.equal(log.upstreamStatus, upstream);
    assert(log.elapsedMs >= 0);
    for (const value of [key, secret]) assert(!JSON.stringify([body, log]).includes(value));
  }
});

test("expired upload proof cannot authorize a signup", async (t) => {
  const { upload, register } = await fixture(t, async () =>
    Response.json({ success: true, data: { url: photo } }),
  );
  const cookie = (await upload(png)).headers.get("set-cookie").split(";")[0];
  const future = Date.now() + 601000;
  t.mock.method(Date, "now", () => future);
  assert.equal((await register({ ...valid, image: photo }, cookie)).status, 400);
});
