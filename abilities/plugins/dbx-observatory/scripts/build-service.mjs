#!/usr/bin/env node
// Bundles service/src into service/dbx-service.cjs and pins the bundle's SHA-256 in plugin.json.
// The host refuses a runtime whose digest differs.
//
//   npm --prefix service ci --ignore-scripts
//   node scripts/build-service.mjs           build and pin
//   node scripts/build-service.mjs --check   rebuild in memory and fail if the committed files differ
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const serviceRoot = join(pluginRoot, "service");
const bundlePath = join(serviceRoot, "dbx-service.cjs");
const manifestPath = join(pluginRoot, "plugin.json");
const { build } = createRequire(join(serviceRoot, "package.json"))("esbuild");

const result = await build({
  absWorkingDir: serviceRoot,
  entryPoints: ["src/main.ts"],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  charset: "utf8",
  legalComments: "none",
  write: false,
  outfile: "dbx-service.cjs",
});
const bundle = Buffer.from(result.outputFiles[0].contents);
const sha256 = createHash("sha256").update(bundle).digest("hex");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const artifacts = manifest.providers.services.flatMap((service) =>
  Object.values(service.runtime.platforms).flatMap((platform) => platform.artifacts),
);

if (process.argv.includes("--check")) {
  if (!existsSync(bundlePath) || !readFileSync(bundlePath).equals(bundle)) {
    throw new Error(`${bundlePath} is out of date. Run: npm run build:service`);
  }
  if (artifacts.some((artifact) => artifact.sha256 !== sha256)) {
    throw new Error("plugin.json pins another service bundle. Run: npm run build:service");
  }
  console.log(`Service bundle is up to date (${sha256}).`);
} else {
  writeFileSync(bundlePath, bundle);
  for (const artifact of artifacts) artifact.sha256 = sha256;
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Wrote ${bundlePath}\n  bytes   ${bundle.length}\n  sha256  ${sha256}`);
}
