/* global fetch */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { after, before, test } from "node:test";
import express from "express";
import { ObjectId } from "mongodb";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { algorithm, userFields } from "../src/auth/auth.ts";
import { readAuthEnv, readFundingEnv, ConfigurationError } from "../src/config/env.ts";
import { activeActor, authenticate, authorize } from "../src/middleware/auth.ts";

const config = {
  BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
  BETTER_AUTH_URL: "http://localhost:4000",
};
const settings = readAuthEnv(config);
const uid = new ObjectId();
const sid = new ObjectId();
const donor = {
  name: "Test",
  email: "test@example.invalid",
  role: "donor",
  status: "active",
  password: "never returned",
};
const primary = await generateKeyPair(algorithm);
const replacement = await generateKeyPair(algorithm);
const keys = createLocalJWKSet({
  keys: [
    { ...(await exportJWK(primary.publicKey)), kid: "first" },
    { ...(await exportJWK(replacement.publicKey)), kid: "second" },
  ],
});

test("active identity preserves missing profile name and email as explicit empty values", () => {
  const actor = activeActor({ role: "donor", status: "active" }, uid.toHexString());
  assert.equal(actor.name, "");
  assert.equal(actor.email, "");
});

function sign(overrides = {}, pair = primary, kid = "first") {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    sub: uid.toHexString(),
    sid: sid.toHexString(),
    iss: settings.issuer,
    aud: settings.audience,
    iat: now,
    exp: now + 300,
    role: "admin",
    ...overrides,
  })
    .setProtectedHeader({ alg: algorithm, kid })
    .sign(pair.privateKey);
}

let user;
let revoked;
const db = {
  collection(name) {
    return {
      async findOne(filter) {
        if (name === "session") {
          assert(filter.expiresAt.$gt instanceof Date);
          return !revoked && sid.equals(filter._id) && uid.equals(filter.userId) ? {} : null;
        }
        assert.equal(name, "user");
        return uid.equals(filter._id) ? user : null;
      },
    };
  },
};

let server;
let base;
before(async () => {
  const app = express();
  const guard = authenticate(db, settings, keys);
  const show = (req, res) => res.json(req.actor);
  app.get("/me", guard, show);
  app.get("/staff", guard, authorize("admin", "volunteer"), show);
  app.get("/bare", authorize("admin"), show);
  for (const role of ["admin", "volunteer", "donor"]) {
    app.get("/" + role, guard, authorize(role), show);
  }
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = "http://127.0.0.1:" + server.address().port;
});
after(() => server.close());

async function request(path, header, code) {
  const headers = { "x-role": "admin", cookie: "ignored=1" };
  if (header) headers.authorization = header;
  const res = await fetch(base + path + "?role=admin", { headers });
  assert.equal(res.status, code);
  const body = await res.json();
  if (code !== 200) assert.deepEqual(body, { error: code === 401 ? "Unauthorized" : "Forbidden" });
  return body;
}

test("issuer, audience, server-only defaults and protected fields", () => {
  assert.equal(settings.issuer, config.BETTER_AUTH_URL);
  assert.equal(settings.audience, "http://localhost:4000/api");
  assert.equal(userFields.role.defaultValue, "donor");
  assert.equal(userFields.status.defaultValue, "active");
  assert.equal(userFields.phoneNumber.required, false);
  for (const field of [userFields.phoneNumber, userFields.role, userFields.status])
    assert.equal(field.input, false);
  for (const invalid of [
    { BETTER_AUTH_SECRET: undefined },
    { BETTER_AUTH_SECRET: "short" },
    { BETTER_AUTH_URL: "http://example.org" },
    { BETTER_AUTH_URL: "https://example.org/path" },
  ]) {
    assert.throws(() => readAuthEnv({ ...config, ...invalid }), ConfigurationError);
  }
  assert.throws(
    () => readAuthEnv({
      ...config,
      NODE_ENV: "production",
      BETTER_AUTH_URL: "http://localhost:4000",
    }),
    ConfigurationError,
  );
  const legacySecret = randomBytes(32).toString("base64");
  assert.equal(
    readAuthEnv({
      ...config,
      NODE_ENV: "production",
      BETTER_AUTH_URL: "https://api.example.invalid",
      BETTER_AUTH_SECRET: legacySecret,
    }).secret,
    legacySecret,
  );
  assert.throws(
    () => readAuthEnv({
      ...config,
      NODE_ENV: "production",
      BETTER_AUTH_URL: "https://api.example.invalid",
      BETTER_AUTH_SECRET: "a".repeat(64),
    }),
    ConfigurationError,
  );
});

test("Vercel preview derives a safe issuer and rejects explicit mismatches", () => {
  const preview = {
    ...config,
    BETTER_AUTH_URL: undefined,
    NODE_ENV: "production",
    VERCEL_ENV: "preview",
    VERCEL_URL: "risklife-preview.vercel.app",
  };
  assert.equal(
    readAuthEnv(preview).issuer,
    "https://risklife-preview.vercel.app",
  );
  assert.throws(
    () => readAuthEnv({
      ...preview,
      BETTER_AUTH_URL: "https://another-preview.example",
    }),
    ConfigurationError,
  );
});

test("Vercel preview funding callbacks use the derived deployment origin", () => {
  const preview = {
    NODE_ENV: "production",
    VERCEL_ENV: "preview",
    VERCEL_URL: "risklife-preview.vercel.app",
    SSLCOMMERZ_STORE_ID: "sandbox-store",
    SSLCOMMERZ_STORE_PASSWORD: "sandbox-password",
    SSLCOMMERZ_IS_LIVE: "false",
  };
  const funding = readFundingEnv(preview, {
    issuer: "https://risklife-preview.vercel.app",
    clientOrigin: "https://risklife-preview.vercel.app",
  });
  assert.equal(
    funding?.callbackBase,
    "https://risklife-preview.vercel.app/api/funding/return",
  );
});

test("missing, malformed and unverifiable credentials fail closed", async () => {
  user = donor;
  for (const header of [undefined, "Basic bad", "Bearer bad token", "Bearer invalid"]) {
    await request("/me", header, 401);
  }
  await request("/bare", undefined, 401);
  await request("/me", "Bearer " + (await sign({}, replacement)), 401);
  const now = Math.floor(Date.now() / 1000);
  for (const claims of [
    { iat: now - 100, exp: now - 1 },
    { iss: "other" },
    { aud: "other" },
    { sub: undefined },
    { sub: "invalid" },
    { sid: undefined },
    { exp: undefined },
    { iat: undefined },
    { exp: now + 600 },
    { sid: new ObjectId().toHexString() },
  ])
    await request("/me", "Bearer " + (await sign(claims)), 401);
});

test("valid keys during rotation, live user status, deletion and revocation", async () => {
  const bearer = "Bearer " + (await sign());
  user = donor;
  const result = await request("/me", bearer, 200);
  assert.deepEqual(result, {
    id: uid.toHexString(),
    email: donor.email,
    name: donor.name,
    image: null,
    phoneNumber: null,
    bloodGroup: null,
    districtId: null,
    upazilaId: null,
    role: "donor",
    status: "active",
  });
  await request("/me", "Bearer " + (await sign({}, replacement, "second")), 200);
  user = null;
  await request("/me", bearer, 401);
  user = { ...donor, status: "blocked" };
  await request("/donor", bearer, 403);
  user = { ...donor, role: "unknown" };
  await request("/me", bearer, 403);
  user = donor;
  revoked = true;
  await request("/me", bearer, 401);
  revoked = false;
});

test("live role overrides token claims, query and headers for single and combined guards", async () => {
  const bearer = "Bearer " + (await sign());
  for (const role of ["admin", "volunteer", "donor"]) {
    user = { ...donor, role };
    await request("/" + role, bearer, 200);
    await request("/admin", bearer, role === "admin" ? 200 : 403);
    await request("/staff", bearer, role === "donor" ? 403 : 200);
  }
});
