import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { URL, fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const sourceRoot = fileURLToPath(new URL("../src/", import.meta.url));

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(fullPath);
    return entry.isFile() && entry.name.endsWith(".ts") ? [fullPath] : [];
  }));
  return nested.flat();
}

test("all relative TypeScript imports resolve with exact path casing", async () => {
  const files = await sourceFiles(sourceRoot);
  const unresolved = [];
  const importPattern = /(?:\bfrom\s*|\bimport\s*)["']([^"']+)["']/g;

  for (const importer of files) {
    const source = await readFile(importer, "utf8");
    for (const match of source.matchAll(importPattern)) {
      const specifier = match[1];
      if (!specifier.startsWith(".")) continue;

      const target = fileURLToPath(new URL(specifier, pathToFileURL(importer)));
      const relativeTarget = path.relative(sourceRoot, target);
      let directory = sourceRoot;
      let exactCase = true;
      for (const segment of relativeTarget.split(path.sep)) {
        if (!(await readdir(directory)).includes(segment)) {
          exactCase = false;
          break;
        }
        directory = path.join(directory, segment);
      }
      if (!exactCase) unresolved.push(`${path.relative(sourceRoot, importer)} -> ${specifier}`);
    }
  }

  assert.deepEqual(unresolved, [], `Unresolved/case-mismatched imports:\n${unresolved.join("\n")}`);
});
