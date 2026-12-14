#!/usr/bin/env node
// Packages the lockfile-pinned billion-context runtime into service/billion-context-service.zip
// and pins its SHA-256 in plugin.json. The marketplace pins every byte, so the archive is built
// from `npm ci` (never `npm install`), without lifecycle scripts or optional dependencies,
// and with fixed entry order, timestamps and modes.
//
//   node scripts/build-service.mjs           build the archive and update plugin.json
//   node scripts/build-service.mjs --check   rebuild in memory and fail if the committed archive differs
import AdmZip from "adm-zip";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const serviceRoot = join(pluginRoot, "service");
const archivePath = join(serviceRoot, "billion-context-service.zip");
const manifestPath = join(pluginRoot, "plugin.json");
const SKIPPED_NAMES = new Set([".bin", ".package-lock.json", ".cache"]);
const FILE_MODE = 0o644; // adm-zip takes permission bits and adds the regular-file type itself

function installDependencies() {
  const args = ["ci", "--ignore-scripts", "--omit=optional", "--no-audit", "--no-fund"];
  if (process.platform === "win32") {
    const npmCli = join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
    execFileSync(process.execPath, [npmCli, ...args], { cwd: serviceRoot, stdio: "inherit" });
  } else {
    execFileSync("npm", args, { cwd: serviceRoot, stdio: "inherit" });
  }
}

function* walk(directory, prefix) {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (SKIPPED_NAMES.has(entry.name)) continue;
    const path = join(directory, entry.name);
    if (lstatSync(path).isSymbolicLink()) throw new Error(`Symlink in service dependencies: ${path}`);
    const name = posix.join(prefix, entry.name);
    if (entry.isDirectory()) yield* walk(path, name);
    else yield { name, path };
  }
}

function collectEntries() {
  const license = join(serviceRoot, "node_modules/billion-context/LICENSE");
  const entries = [
    { name: "LICENSE-billion-context", data: readFileSync(license) },
    { name: "package.json", data: readFileSync(join(serviceRoot, "package.json")) },
    { name: "package-lock.json", data: readFileSync(join(serviceRoot, "package-lock.json")) },
    ...[...walk(join(serviceRoot, "node_modules"), "node_modules")].map(({ name, path }) => ({ name, data: readFileSync(path) }))
  ];
  return entries.sort((a, b) => (a.name < b.name ? -1 : 1));
}

function buildArchive(entries) {
  const zip = new AdmZip();
  const stamp = new Date(1980, 0, 1, 0, 0, 0); // local-time fields, so the DOS timestamp does not depend on the time zone
  for (const { name, data } of entries) {
    zip.addFile(name, data, "", FILE_MODE);
    zip.getEntry(name).header.time = stamp;
  }
  return zip.toBuffer();
}

function signature(buffer) {
  return new Map(new AdmZip(buffer).getEntries().map((entry) => [entry.entryName, entry.header.crc]));
}

function pinDigest(sha256) {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  for (const service of manifest.providers.services) {
    for (const platform of Object.values(service.runtime.platforms)) {
      for (const artifact of platform.artifacts) artifact.sha256 = sha256;
    }
  }
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

const check = process.argv.includes("--check");
installDependencies();
const entries = collectEntries();
const built = buildArchive(entries);
const sha256 = createHash("sha256").update(built).digest("hex");

if (check) {
  if (!existsSync(archivePath)) throw new Error("service/billion-context-service.zip is missing");
  const committed = readFileSync(archivePath);
  const expected = signature(built);
  const actual = signature(committed);
  const differing = [...new Set([...expected.keys(), ...actual.keys()])].filter((name) => expected.get(name) !== actual.get(name));
  if (differing.length > 0) throw new Error(`Committed archive differs from the lockfile install in ${differing.length} entries, e.g. ${differing.slice(0, 5).join(", ")}`);
  console.log(`Archive contents match the lockfile (${entries.length} files). Committed sha256 ${createHash("sha256").update(committed).digest("hex")}; fresh build ${sha256}.`);
} else {
  writeFileSync(archivePath, built);
  pinDigest(sha256);
  console.log(`Wrote ${archivePath}\n  files   ${entries.length}\n  bytes   ${built.length}\n  sha256  ${sha256}`);
}
