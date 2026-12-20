import test from "node:test";
import assert from "node:assert/strict";

test("Better Auth client uses cookie-based session and token routes", async (t) => {
  const paths = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const path = new globalThis.URL(url, "http://localhost:3000").pathname;
    paths.push(path);
    assert.equal(options.credentials, "include");
    return globalThis.Response.json(path.endsWith("/token") ? { token: "test-only" } : null);
  });
  const { authClient } = await import("../src/lib/auth-client.ts");
  const session = await authClient.getSession();
  assert.equal(session.data, null);
  const result = await authClient.token();
  assert.equal(result.data?.token, "test-only");
  assert.deepEqual(paths, ["/api/auth/get-session", "/api/auth/token"]);
});
