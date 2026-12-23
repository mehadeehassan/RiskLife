/* global URL */
import assert from "node:assert/strict";
import { chmod, mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import test from "node:test";

test("root Vercel Services config routes API first and uses repository roots", async () => {
  const config = JSON.parse(await readFile(
    new URL("../../vercel.json", import.meta.url),
    "utf8",
  ));
  assert.deepEqual(Object.keys(config.services), ["client", "server"]);
  assert.equal(config.services.client.root, "client/");
  assert.equal(config.services.client.framework, "nextjs");
  assert.equal(config.services.client.installCommand, config.services.server.installCommand);
  assert.match(config.services.client.installCommand, /npm ci --include=dev/);
  assert.match(config.services.client.installCommand, /-f package-lock\.json/);
  assert.match(config.services.client.installCommand, /-f \.\.\/package-lock\.json/);
  assert.match(config.services.client.buildCommand, /NEXT_PUBLIC_API_URL/);
  assert.match(config.services.client.buildCommand, /@risklife\/client/);
  assert.equal(config.services.server.root, "server/");
  assert.equal(config.services.server.framework, "express");
  assert.equal(config.services.server.entrypoint, "src/vercel.ts");
  assert.match(config.services.server.installCommand, /npm ci --include=dev/);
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

test("Vercel install command resolves the monorepo lockfile from root or service cwd", async (t) => {
  const fixtureRoot = await mkdtemp(join(tmpdir(), "risklife-vercel-install-"));
  t.after(() => rm(fixtureRoot, { recursive: true, force: true }));

  const binDirectory = join(fixtureRoot, "bin");
  await mkdir(binDirectory);
  await mkdir(join(fixtureRoot, "client"));
  await mkdir(join(fixtureRoot, "server"));
  await writeFile(join(fixtureRoot, "package-lock.json"), "{}\n");

  const tracePath = join(fixtureRoot, "install-prefixes.txt");
  const npmStub = join(binDirectory, "npm");
  const npmStubSource = [
    "#!/bin/sh",
    "set -eu",
    '[ "$1" = ci ]',
    '[ "$2" = --include=dev ]',
    'target="$PWD"',
    'if [ "$#" -eq 4 ]; then',
    '  [ "$3" = --prefix ]',
    '  target=$(cd "$4" && pwd)',
    "fi",
    '[ -f "$target/package-lock.json" ]',
    'printf "%s\\n" "$target" >> "$RISK_TEST_TRACE"',
    "",
  ].join("\n");
  await writeFile(npmStub, npmStubSource);
  await chmod(npmStub, 0o755);

  const config = JSON.parse(await readFile(
    new URL("../../vercel.json", import.meta.url),
    "utf8",
  ));
  const installCommand = config.services.client.installCommand;
  for (const cwd of [fixtureRoot, join(fixtureRoot, "client"), join(fixtureRoot, "server")]) {
    const result = spawnSync("sh", ["-c", installCommand], {
      cwd,
      encoding: "utf8",
      env: {
        PATH: `${binDirectory}:${process.env.PATH}`,
        RISK_TEST_TRACE: tracePath,
      },
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
  }

  const resolvedRoots = (await readFile(tracePath, "utf8")).trim().split("\n");
  const expectedRoot = await realpath(fixtureRoot);
  assert.deepEqual(resolvedRoots, [expectedRoot, expectedRoot, expectedRoot]);
});
