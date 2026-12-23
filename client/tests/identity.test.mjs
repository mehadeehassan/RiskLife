import test from "node:test";
import assert from "node:assert/strict";
import { dashboardPath } from "../src/lib/dashboard-path.ts";
import { authFailure, resolveApiBase, verifyBearer } from "../src/lib/identity.ts";

test("only approved local destinations survive login", () => {
  const detail = "/donation-requests/507f1f77bcf86cd799439011";
  assert.equal(dashboardPath(detail), detail);
  assert.equal(dashboardPath("/dashboard/all-users?page=2"), "/dashboard/all-users?page=2");
  for (const path of [
    detail + "/../login",
    detail + "?next=//outside.invalid",
    "https://outside.invalid",
    "//outside.invalid",
    "/dashboard/../login",
    "/dashboard%2F%2Foutside.invalid",
    "/dashboard\\evil",
    "/login",
    "/dashboard\n",
    ["/dashboard"],
    null,
  ]) {
    assert.equal(dashboardPath(path), "/dashboard");
  }
  assert.equal(dashboardPath("/dashboard?view=mine&_rsc=a#recent"), "/dashboard?view=mine#recent");
});

test("production API URLs must be explicit HTTPS /api origins", () => {
  assert.equal(resolveApiBase(undefined, false), "http://localhost:4000/api");
  assert.equal(
    resolveApiBase("http://127.0.0.1:43987/api/", false),
    "http://127.0.0.1:43987/api",
  );
  assert.equal(
    resolveApiBase("https://api.risklife.example/api", true),
    "https://api.risklife.example/api",
  );
  assert.equal(
    resolveApiBase("http://127.0.0.1:43987/api", true),
    "http://127.0.0.1:43987/api",
  );
  assert.throws(() => resolveApiBase(undefined, true), /required in production/);
  for (const value of [
    "http://api.risklife.example/api",
    "https://api.risklife.example/v1",
    "https://api.risklife.example/api?mode=test",
    "https://user:password@api.risklife.example/api",
  ]) {
    assert.throws(() => resolveApiBase(value, true), /NEXT_PUBLIC_API_URL/);
  }
});

test("verify a fresh backend identity for all three roles and reject invalid states", async (t) => {
  let status = 200;
  const user = {
    id: "fixture",
    name: "Example",
    email: "example@example.invalid",
    status: "active",
    role: "donor",
    image: null,
  };
  const request = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert(url.endsWith("/auth/me"));
    assert.equal(init.headers.Authorization, "Bearer test-only");
    assert.equal(init.cache, "no-store");
    assert.equal(init.credentials, "omit");
    return globalThis.Response.json(user, { status });
  });
  for (const role of ["admin", "volunteer", "donor", "unknown"]) {
    user.role = role;
    const result = await verifyBearer("test-only");
    assert.equal(result.state, role === "unknown" ? "blocked" : "active");
  }
  user.role = "admin";
  user.status = "blocked";
  assert.equal((await verifyBearer("test-only")).state, "blocked");
  for (const [code, state] of [
    [401, "expired"],
    [403, "blocked"],
    [503, "unavailable"],
  ]) {
    status = code;
    assert.equal((await verifyBearer("test-only")).state, state);
    assert.equal(authFailure(code).state, state);
  }
  assert.equal(request.mock.callCount(), 8);
});
