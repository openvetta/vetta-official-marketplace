// @vitest-environment node
import AdmZip from "adm-zip";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "../plugin.json";
import { buildProxyConfig } from "../src/domain/proxy-config";
import en from "../locales/en.json";
import zh from "../locales/zh.json";

const root = process.cwd();
const archive = readFileSync(resolve(root, "service/billion-context-service.zip"));
const service = manifest.providers.services[0]!;

describe("the packaged service", () => {
  it("is the archive plugin.json pins, for every platform", () => {
    const digest = createHash("sha256").update(archive).digest("hex");
    for (const [platform, definition] of Object.entries(service.runtime.platforms)) {
      expect(definition.artifacts, platform).toEqual([{ sha256: digest, archive: "zip", destination: "service" }]);
      expect(definition.executable, platform).toBe(service.runtime.entry);
    }
  });

  it("holds the entry the host runs, billion-context's license, and nothing that could not unpack safely", () => {
    const names = new AdmZip(archive).getEntries().map((entry) => entry.entryName);
    expect(names).toContain(service.runtime.entry.replace(/^service\//u, ""));
    expect(names).toContain("LICENSE-billion-context");
    expect(names.filter((name) => name.startsWith("/") || name.includes("..") || name.includes("/.bin/"))).toEqual([]);
    for (const entry of new AdmZip(archive).getEntries()) {
      expect((entry.attr >>> 16) & 0o170000, entry.entryName).toBe(0o100000);
      expect((entry.attr >>> 16) & 0o777, entry.entryName).toBe(0o644);
    }
  });

  it("is built from the exact version the lockfile pins", () => {
    const lock = JSON.parse(readFileSync(resolve(root, "service/package-lock.json"), "utf8")) as { packages: Record<string, { version?: string }> };
    expect(lock.packages["node_modules/billion-context"]?.version).toBe("0.1.219");
    expect(service.runtime.version.startsWith("0.1.219")).toBe(true);
  });
});

describe("how the host starts it", () => {
  it("binds to loopback on the assigned port and never updates itself", () => {
    expect(service.runtime.kind).toBe("host-node");
    expect(service.process.args).toEqual([
      "--port", "${VETTA_SERVICE_PORT}",
      "--host", "127.0.0.1",
      "--config", "${VETTA_SERVICE_DATA_DIR}/config/billion-context/billion-context.json",
      "--no-auto-update"
    ]);
    expect(service.health.path).toBe("/__bili/health");
  });

  it("keeps config, data, state and cache inside the service's own directories", () => {
    expect(service.process.env).toMatchObject({
      XDG_CONFIG_HOME: "${VETTA_SERVICE_DATA_DIR}/config",
      XDG_DATA_HOME: "${VETTA_SERVICE_DATA_DIR}/data",
      XDG_STATE_HOME: "${VETTA_SERVICE_DATA_DIR}/state",
      XDG_CACHE_HOME: "${VETTA_SERVICE_CACHE_DIR}"
    });
  });

  it("switches off every update, download and home-directory scan that has a switch", () => {
    expect(service.process.env).toMatchObject({
      ACP_AUTO_UPDATE: "0",
      BILI_ADVISORY_CHECK: "0",
      BILI_RELEASE_NOTES_CHECK: "0",
      BILI_SQLITE_AUTO_DOWNLOAD: "0",
      BILI_CONFLICT_SCAN: "0",
      BILI_ANNOUNCEMENTS_URL: "http://127.0.0.1:${VETTA_SERVICE_PORT}/__bili/remote-notices-disabled"
    });
    expect(buildProxyConfig([])).toMatchObject({ autoUpdate: false, advisoryCheck: false, releaseNotesCheck: false, storage: { sqliteAutoDownload: false } });
  });

  it("declares the permissions the plugin uses and the host contract it needs", () => {
    expect(manifest.pluginApiVersion).toBe("^2.19.0");
    expect([...manifest.permissions].sort()).toEqual(["models.manage", "secrets.read", "secrets.write", "shell.openExternal", "storage.read", "storage.write", "ui.slot.ability-detail"]);
    expect(manifest).not.toHaveProperty("network");
    expect(manifest).not.toHaveProperty("agent");
  });
});

describe("user-visible text", () => {
  it("has the same keys in English and Simplified Chinese", () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
  });

  it("credits billion-context with a link in the settings text and the shipped license", () => {
    expect(readFileSync(resolve(root, "LICENSE"), "utf8")).toContain("Attribution on Product Surfaces");
    expect(readFileSync(resolve(root, "README.md"), "utf8")).toContain("https://github.com/ranxianglei/billion-context");
    for (const file of ["detail.json", "detail.zh.json"]) {
      expect(readFileSync(resolve(root, file), "utf8")).toContain("https://github.com/ranxianglei/billion-context");
    }
  });
});
