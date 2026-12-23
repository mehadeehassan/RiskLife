/* global process, console */
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { readFile, stat } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { runInNewContext } from "node:vm";

const buildDirectory = resolve(process.argv[2] ?? ".next");
const manifestPath = resolve(buildDirectory, "server/app-paths-manifest.json");
const appPaths = JSON.parse(await readFile(manifestPath, "utf8"));
const staticDirectory = resolve(buildDirectory, "static");

function publicRoute(entry) {
  const segments = entry.replace(/\/page$/, "").split("/")
    .filter((segment) => !/^\([^/]+\)$/.test(segment));
  return segments.join("/") || "/";
}

async function measureFile(relativePath) {
  const filePath = resolve(buildDirectory, relativePath);
  if (!filePath.startsWith(buildDirectory + sep))
    throw new Error("The build manifest contains an invalid asset path.");
  const contents = await readFile(filePath);
  return {
    file: relativePath,
    rawBytes: (await stat(filePath)).size,
    gzipBytes: gzipSync(contents, { level: 9 }).byteLength,
    brotliBytes: brotliCompressSync(contents, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
    }).byteLength,
  };
}

const routes = [];
for (const [entry, serverFile] of Object.entries(appPaths)) {
  if (!serverFile.endsWith("/page.js")) continue;
  const clientManifestPath = join(
    buildDirectory,
    "server",
    dirname(serverFile),
    "page_client-reference-manifest.js",
  );
  const source = await readFile(clientManifestPath, "utf8");
  const sandbox = { globalThis: {} };
  runInNewContext(source, sandbox, {
    timeout: 1000,
    contextCodeGeneration: { strings: false, wasm: false },
  });
  const routeManifest = sandbox.globalThis.__RSC_MANIFEST?.[entry];
  if (!routeManifest?.entryJSFiles)
    throw new Error(`The client-reference manifest is invalid for route ${publicRoute(entry)}.`);
  const assets = [...new Set(
    Object.values(routeManifest.entryJSFiles)
      .flat()
      .filter((asset) => typeof asset === "string" && asset.endsWith(".js")),
  )];
  const files = await Promise.all(assets.map(measureFile));
  routes.push({
    route: publicRoute(entry),
    jsFiles: files.length,
    rawBytes: files.reduce((total, file) => total + file.rawBytes, 0),
    gzipBytes: files.reduce((total, file) => total + file.gzipBytes, 0),
    brotliBytes: files.reduce((total, file) => total + file.brotliBytes, 0),
    files: files.map(({ file }) => file),
  });
}

if (routes.length === 0 || !await stat(staticDirectory).catch(() => null))
  throw new Error("No App Router client bundles were found in this build.");

routes.sort((left, right) => left.route.localeCompare(right.route));
console.log(JSON.stringify({
  buildDirectory,
  measurement: "route manifest JavaScript assets; shared assets included per route; no cache reuse modeled",
  routes,
}, null, 2));
