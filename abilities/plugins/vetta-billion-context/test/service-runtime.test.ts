import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import manifest from "../plugin.json";
import { bundledArchiveUrl } from "../src/package-location";
import { ensureServiceStarted } from "../src/service-runtime";
import { fixture } from "./helpers";

afterEach(() => { vi.unstubAllGlobals(); });

describe("installing the bundled proxy", () => {
  it("reads the archive from the plugin's own package, verifies it, and hands it to the host", async () => {
    const f = fixture({ status: { phase: "stopped", installed: false } });
    const bundled = readFileSync(resolve(process.cwd(), "service/billion-context-service.zip"));
    const fetchMock = vi.fn(async (_url: string) => new Response(bundled));
    vi.stubGlobal("fetch", fetchMock);

    await ensureServiceStarted(f.context, []);

    expect(fetchMock).toHaveBeenCalledWith("vetta-plugin://vetta-billion-context/versions/0.2.0/service/billion-context-service.zip");
    expect(f.services.install).toHaveBeenCalledWith("proxy", [{ destination: "service", data: bundled.toString("base64") }]);
    expect(f.services.start).toHaveBeenCalledWith("proxy");
  });

  it("finds the archive next to dist/ whether the plugin is installed or dev-linked", () => {
    expect(bundledArchiveUrl("vetta-plugin://vetta-billion-context/versions/0.1.0/dist/assets/index-abc123.js?v=0.1.0&reload=1"))
      .toBe("vetta-plugin://vetta-billion-context/versions/0.1.0/service/billion-context-service.zip");
    expect(bundledArchiveUrl("vetta-plugin://vetta-billion-context/dist/assets/index-abc123.js"))
      .toBe("vetta-plugin://vetta-billion-context/service/billion-context-service.zip");
    expect(() => bundledArchiveUrl("vetta-plugin://vetta-billion-context/remoteEntry.js")).toThrow("Cannot locate the plugin package");
  });

  it("refuses an archive whose digest differs from plugin.json, before the host install API is called", async () => {
    const f = fixture({ status: { phase: "stopped", installed: false } });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));

    await expect(ensureServiceStarted(f.context, [])).rejects.toThrow("checksum mismatch");
    expect(f.services.install).not.toHaveBeenCalled();
    expect(f.services.start).not.toHaveBeenCalled();
  });

  it("starts an already installed proxy without fetching anything", async () => {
    const f = fixture({ status: { phase: "stopped", installed: true } });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await ensureServiceStarted(f.context, []);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(f.services.install).not.toHaveBeenCalled();
    expect(f.services.start).toHaveBeenCalledTimes(1);
  });

  it("pins the same digest for every platform it supports", () => {
    const digests = Object.values(manifest.providers.services[0]!.runtime.platforms).flatMap((platform) => platform.artifacts.map((artifact) => artifact.sha256));
    expect(new Set(digests).size).toBe(1);
  });
});
