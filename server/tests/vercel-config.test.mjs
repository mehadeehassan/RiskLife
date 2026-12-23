/* global URL */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("root Vercel Services config routes API first and uses repository roots", async () => {
  const config = JSON.parse(await readFile(
    new URL("../../vercel.json", import.meta.url),
    "utf8",
  ));
  assert.deepEqual(Object.keys(config.services), ["client", "server"]);
  assert.equal(config.services.client.root, "client/");
  assert.equal(config.services.client.framework, "nextjs");
  assert.match(config.services.client.installCommand, /npm ci --include=dev --prefix \.\./);
  assert.match(config.services.client.buildCommand, /NEXT_PUBLIC_API_URL/);
  assert.match(config.services.client.buildCommand, /@risklife\/client/);
  assert.equal(config.services.server.root, "server/");
  assert.equal(config.services.server.framework, "express");
  assert.equal(config.services.server.entrypoint, "src/vercel.ts");
  assert.match(config.services.server.installCommand, /npm ci --include=dev --prefix \.\./);
  assert.match(config.services.server.buildCommand, /@risklife\/server/);
  assert.deepEqual(config.rewrites, [
    {
      source: "/api/(.*)",
      destination: { service: "server" },
    },
    {
      source: "/(.*)",
      destination: { service: "client" },
    },
  ]);
  assert.equal(config.buildCommand, undefined);
  assert.equal(config.framework, undefined);
  assert.equal(config.functions, undefined);
  assert.equal(config.services.client.bindings, undefined);
  assert.equal(config.services.server.bindings, undefined);
});
