#!/usr/bin/env node
// Bundles service/src into service/mail-service.cjs, writes the licenses of everything inside it,
// and pins the bundle's SHA-256 in plugin.json. The host refuses a runtime whose digest differs.
//
//   npm --prefix service ci --ignore-scripts
//   node scripts/build-service.mjs           build and pin
//   node scripts/build-service.mjs --check   rebuild in memory and fail if the committed files differ
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const serviceRoot = join(pluginRoot, "service");
const bundlePath = join(serviceRoot, "mail-service.cjs");
const licensesPath = join(serviceRoot, "THIRD-PARTY-LICENSES.txt");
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
  metafile: true,
  write: false,
  outfile: "mail-service.cjs"
});
const bundle = Buffer.from(result.outputFiles[0].contents);

function packageOf(input) {
  const match = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//u.exec(input);
  return match?.[1];
}

function licenses() {
  const directories = [...new Set(Object.keys(result.metafile.inputs).map(packageOf).filter(Boolean))].sort();
  return directories.map((directory) => {
    const root = join(serviceRoot, directory);
    const { name, version, license } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    const file = readdirSync(root).sort().find((entry) => /^licen[cs]e/iu.test(entry));
    const text = file ? readFileSync(join(root, file), "utf8").trim() : `License: ${license}`;
    return `${name}@${version} (${license})\n\n${text}\n`;
  }).join(`\n${"-".repeat(80)}\n\n`);
}

const notices = Buffer.from(licenses());
const sha256 = createHash("sha256").update(bundle).digest("hex");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const artifacts = manifest.providers.services.flatMap((service) => Object.values(service.runtime.platforms).flatMap((platform) => platform.artifacts));

if (process.argv.includes("--check")) {
  for (const [path, expected] of [[bundlePath, bundle], [licensesPath, notices]]) {
    if (!existsSync(path) || !readFileSync(path).equals(expected)) throw new Error(`${path} is out of date. Run: npm run build:service`);
  }
  if (artifacts.some((artifact) => artifact.sha256 !== sha256)) throw new Error("plugin.json pins another service bundle. Run: npm run build:service");
  console.log(`Service bundle is up to date (${sha256}).`);
} else {
  writeFileSync(bundlePath, bundle);
  writeFileSync(licensesPath, notices);
  for (const artifact of artifacts) artifact.sha256 = sha256;
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Wrote ${bundlePath}\n  bytes   ${bundle.length}\n  sha256  ${sha256}`);
}
