import assert from "node:assert/strict";
import test from "node:test";
import nextConfig from "../next.config.ts";
import { buildContentSecurityPolicy } from "../src/lib/security-policy.ts";

const nonce = "YWJjZGVmZ2hpamtsbW5vcA==";

test("production CSP is nonce-based and limited to the configured API origin", () => {
  const policy = buildContentSecurityPolicy(nonce, "https://api.example.test/api");
  assert.match(policy, /script-src 'self' 'nonce-YWJjZGVmZ2hpamtsbW5vcA==' 'strict-dynamic'/);
  assert.match(policy, /style-src 'self' 'nonce-/);
  assert.match(policy, /style-src-attr 'unsafe-inline'/);
  assert.match(policy, /connect-src 'self' https:\/\/api\.example\.test/);
  assert.match(policy, /img-src 'self' blob: data: https:\/\/i\.ibb\.co/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.match(policy, /object-src 'none'/);
  assert.match(policy, /upgrade-insecure-requests/);
  assert.doesNotMatch(policy, /unsafe-eval/);
});

test("development CSP adds only the development requirements", () => {
  const policy = buildContentSecurityPolicy(nonce, "http://localhost:43987/api", true);
  assert.match(policy, /unsafe-eval/);
  assert.match(policy, /ws: wss:/);
  assert.doesNotMatch(policy, /upgrade-insecure-requests/);
});

test("invalid nonce and API origins fail instead of broadening the policy", () => {
  assert.throws(() => buildContentSecurityPolicy("bad nonce"), /nonce/);
  for (const apiBase of [
    "javascript:alert(1)",
    "https://user:password@api.example.test/api",
    "/api",
  ])
    assert.throws(() => buildContentSecurityPolicy(nonce, apiBase), /NEXT_PUBLIC_API_URL/);
});

test("Next applies non-CSP security headers to every route", async () => {
  const rules = await nextConfig.headers();
  const catchAll = rules.find((rule) => rule.source === "/:path*");
  assert.ok(catchAll);
  assert.deepEqual(
    catchAll.headers.map(({ key, value }) => [key, value]),
    [
      ["Permissions-Policy", "camera=(), geolocation=(), microphone=()"],
      ["Referrer-Policy", "strict-origin-when-cross-origin"],
      ["X-Content-Type-Options", "nosniff"],
      ["X-Frame-Options", "DENY"],
    ],
  );
});
