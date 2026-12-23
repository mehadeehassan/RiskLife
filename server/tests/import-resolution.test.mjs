import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const sourceRoot = fileURLToPath(new URL("../src/", import.meta.url));

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.isFile() && entry.name.endsWith(".ts") ? [path] : [];
  });
}

function resolvesWithExactCase(importer, specifier) {
  let current = dirname(importer);
  for (const segment of specifier.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      current = dirname(current);
      continue;
    }
    let entries;
    try {
      entries = readdirSync(current);
    } catch {
      return false;
    }
    if (!entries.includes(segment)) return false;
    current = join(current, segment);
  }
  try {
    return statSync(current).isFile();
  } catch {
    return false;
  }
}

test("every relative Server TypeScript import resolves with exact path casing", () => {
  const failures = [];
  const importPattern = /(?:\\bfrom\\s*|\\bimport\\s*\\(\\s*)["'](\\.{1,2}\\/[^"']+)["']/g;

  for (const file of sourceFiles(sourceRoot)) {
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(importPattern)) {
      const specifier = match[1];
      if (!resolvesWithExactCase(file, specifier)) {
        failures.push({ file: file.slice(sourceRoot.length), specifier });
      }
    }
  }

  assert.deepEqual(failures, [], "Found unresolved or incorrectly cased relative imports");
});
