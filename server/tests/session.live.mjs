/* global fetch */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { readEnv } from "../src/config/env.ts";
import { createDatabase } from "../src/db/database.ts";

// Opt in only against local services connected to the same development database.
test("local Atlas registration, SSR, logout, login, expiry and revocation", async (t) => {
  const origin = "http://localhost:3000";
  const dbPool = createDatabase(readEnv());
  const db = await dbPool.connect();
  const email = "p06-" + randomUUID() + "@example.invalid";
  const password = randomUUID();
  const name = "Session test";
  const users = db.collection("user");
  const sessions = db.collection("session");
  t.after(async () => {
    try {
      const fixture = await users.findOne({ email, name });
      if (fixture) {
        const userId = fixture._id;
        await sessions.deleteMany({ userId });
        await db.collection("account").deleteMany({ userId });
        await users.deleteOne({ _id: userId, email });
        assert.equal(await users.countDocuments({ email }), 0);
      }
    } finally {
      await dbPool.close();
    }
  });
  let cookie = "";
  async function auth(path, body) {
    const response = await fetch(origin + "/api/auth/" + path, {
      method: body ? "POST" : "GET",
      redirect: "manual",
      headers: { cookie, origin, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return response;
  }
  function acceptSession(response) {
    cookie = response.headers
      .getSetCookie()
      .map((line) => line.split(";")[0])
      .join("; ");
    assert(cookie.includes("session_token="));
  }
  async function dashboard(active) {
    const response = await fetch(origin + "/dashboard", {
      headers: { cookie },
      redirect: "manual",
    });
    const html = await response.text();
    assert.equal(response.status, active ? 200 : 307);
    assert.equal(html.includes(email), active);
  }
  async function token() {
    const response = await auth("token");
    assert.equal(response.status, 200);
    return (await response.json()).token;
  }
  async function me(jwt) {
    return (
      await fetch("http://localhost:4000/api/auth/me", {
        headers: { authorization: "Bearer " + jwt },
      })
    ).status;
  }

  const register = await auth("sign-up/email", {
    name,
    email,
    password,
    districtId: "1",
    upazilaId: "1",
    bloodGroup: "O+",
  });
  assert.equal(register.status, 201);
  acceptSession(register);
  const fixture = await users.findOne({ email, name });
  assert(fixture);
  const userId = fixture._id;
  await dashboard(true);
  await dashboard(true);
  const original = await token();
  assert.equal(await me(original), 200);
  const logout = await auth("sign-out", {});
  assert.equal(logout.status, 200);
  assert(
    logout.headers
      .getSetCookie()
      .some((item) => item.includes("session_token=") && /max-age=0/i.test(item)),
  );
  assert.equal(await sessions.countDocuments({ userId }), 0);
  assert.equal(await me(original), 401);
  await dashboard(false);
  cookie = "";
  const invalid = await auth("sign-in/email", { email, password: randomUUID() });
  assert.equal(invalid.status, 401);
  for (const mode of ["expired", "revoked"]) {
    const login = await auth("sign-in/email", { email, password, rememberMe: mode === "revoked" });
    assert.equal(login.status, 200);
    acceptSession(login);
    const jwt = await token();
    assert.equal(await me(jwt), 200);
    await dashboard(true);
    if (mode === "expired")
      await sessions.updateMany({ userId }, { $set: { expiresAt: new Date(0) } });
    else await sessions.deleteMany({ userId });
    assert.equal(await me(jwt), 401);
    await dashboard(false);
    cookie = "";
  }
});
