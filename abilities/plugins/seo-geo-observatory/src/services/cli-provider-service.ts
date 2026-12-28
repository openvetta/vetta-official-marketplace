import type { Disposable, PluginCliProviderStatus, PluginContext } from "@vetta-org/plugin-sdk";
import type { CliToolStatus, PerformanceObservatorySlice } from "../domain/observatory-types";

/** Providers declared in `plugin.json#providers.cli` (host-managed, optional). */
const MANAGED_CLI_IDS: ReadonlyArray<{ id: "lighthouse" | "wrangler"; command: "lighthouse" | "wrangler" }> = [
  { id: "lighthouse", command: "lighthouse" },
  { id: "wrangler", command: "wrangler" },
];

/** Native executables we run directly through `ctx.command.run` (declared in `plugin.json#commands`). */
const NATIVE_CLI_PROBES: ReadonlyArray<{ command: "gcloud" | "curl"; args: string[] }> = [
  { command: "gcloud", args: ["--version"] },
  { command: "curl", args: ["--version"] },
];

function firstLine(text: string | undefined): string | undefined {
  const line = (text ?? "").trim().split(/\r?\n/)[0]?.trim();
  return line ? line.slice(0, 120) : undefined;
}

function statusFromProviderStatus(command: CliToolStatus["command"], status: PluginCliProviderStatus, checkedAt: string): CliToolStatus {
  const version = status.version ?? (status.phase === "ready" ? firstLine(status.recentOutput) : undefined);
  const base = { command, checkedAt, phase: status.phase, installable: true };
  switch (status.phase) {
    case "ready":
      return { ...base, available: true, version: version ?? "available" };
    case "missing":
      return { ...base, available: false, reason: "not-installed", detail: "Not installed — install it on demand." };
    case "disabled":
      return { ...base, available: false, reason: "disabled", detail: status.message ?? "Plugin disabled" };
    case "failed":
      return { ...base, available: false, reason: "error", detail: (status.message ?? firstLine(status.recentOutput) ?? "Probe failed").slice(0, 160) };
    default:
      return { ...base, available: false, detail: status.phase };
  }
}

async function probeNativeCli(
  ctx: PluginContext,
  command: "gcloud" | "curl",
  args: string[],
  checkedAt: string,
): Promise<CliToolStatus> {
  if (!ctx.permissions.has("agent.command.run")) {
    return {
      command,
      available: false,
      reason: "disabled",
      detail: "agent.command.run permission not granted",
      checkedAt,
    };
  }
  try {
    const res = await ctx.command.run(command, args, { timeoutMs: 8_000 });
    if (res.exitCode === 0) {
      return { command, available: true, version: firstLine(res.stdout || res.stderr) ?? "available", checkedAt };
    }
    return {
      command,
      available: false,
      reason: "error",
      detail: (res.stderr || res.stdout || `exit ${res.exitCode}`).trim().slice(0, 160),
      checkedAt,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const isNotFound = /ENOENT|not found|spawn/i.test(msg);
    const isDisabled = /disabled|denied|permission|not allowed/i.test(msg);
    return {
      command,
      available: false,
      reason: isDisabled ? "disabled" : isNotFound ? "not-installed" : "error",
      detail: msg.slice(0, 160),
      checkedAt,
    };
  }
}

/**
 * CLI statuses come from host-managed providers (`ctx.cliProviders`, declared in
 * `plugin.json#providers.cli` with `optional: true`) plus direct probes for the handful of
 * native commands this plugin runs through `ctx.command.run` (gcloud ADC, curl push).
 */
export async function listCliStatuses(ctx: PluginContext): Promise<CliToolStatus[]> {
  const checkedAt = new Date().toISOString();

  const managed = MANAGED_CLI_IDS.map(async ({ id, command }): Promise<CliToolStatus> => {
    if (typeof ctx.cliProviders?.getStatus === "function") {
      try {
        const status = await ctx.cliProviders.getStatus(id);
        return statusFromProviderStatus(command, status, checkedAt);
      } catch (error) {
        return {
          command,
          available: false,
          reason: "error",
          detail: error instanceof Error ? error.message : String(error),
          checkedAt,
          installable: true,
        };
      }
    }
    // Host without cliProviders (older builds): probe directly.
    return probeNativeCommand(ctx, command, checkedAt);
  });

  const native = NATIVE_CLI_PROBES.map(({ command, args }) => probeNativeCli(ctx, command, args, checkedAt));

  return [...(await Promise.all(managed)), ...(await Promise.all(native))];
}

async function probeNativeCommand(
  ctx: PluginContext,
  command: "lighthouse" | "wrangler",
  checkedAt: string,
): Promise<CliToolStatus> {
  if (!ctx.permissions.has("agent.command.run")) {
    return { command, available: false, reason: "disabled", detail: "agent.command.run permission not granted", checkedAt };
  }
  try {
    const res = await ctx.command.run(command, ["--version"], { timeoutMs: 8_000 });
    if (res.exitCode === 0) {
      return { command, available: true, version: firstLine(res.stdout || res.stderr) ?? "available", checkedAt };
    }
    return {
      command,
      available: false,
      reason: "error",
      detail: (res.stderr || res.stdout || `exit ${res.exitCode}`).trim().slice(0, 160),
      checkedAt,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const isNotFound = /ENOENT|not found|spawn/i.test(msg);
    return {
      command,
      available: false,
      reason: isNotFound ? "not-installed" : "error",
      detail: msg.slice(0, 160),
      checkedAt,
      installable: true,
    };
  }
}

/** Probe again; optional providers are only probed, never auto-installed. */
export async function retryCliProvider(ctx: PluginContext, providerId: string): Promise<void> {
  if (typeof ctx.cliProviders?.retry === "function") {
    await ctx.cliProviders.retry(providerId);
  }
}

/** Run the declared installer from a user action. */
export async function installCliProvider(ctx: PluginContext, providerId: string): Promise<void> {
  if (typeof ctx.cliProviders?.install !== "function") {
    throw new Error("Host does not support CLI provider installation.");
  }
  await ctx.cliProviders.install(providerId);
}

export function onCliProviderStatusChanged(
  ctx: PluginContext,
  listener: (status: PluginCliProviderStatus) => void,
): Disposable | null {
  if (typeof ctx.cliProviders?.onStatusChanged !== "function") return null;
  return ctx.cliProviders.onStatusChanged(listener);
}

export async function runLocalLighthouseAudit(
  ctx: PluginContext,
  targetUrl: string,
  strategy: "mobile" | "desktop" = "mobile",
): Promise<PerformanceObservatorySlice> {
  const fetchedAt = new Date().toISOString();
  const args = [
    targetUrl,
    "--output=json",
    "--quiet",
    "--chrome-flags=--headless=new --no-sandbox",
    "--only-categories=performance,seo,accessibility,best-practices",
    ...(strategy === "desktop" ? ["--preset=desktop"] : []),
  ];

  let res: { exitCode: number | null; stdout: string; stderr: string };
  const providerStatus =
    typeof ctx.cliProviders?.getStatus === "function" ? await ctx.cliProviders.getStatus("lighthouse").catch(() => null) : null;

  if (typeof ctx.cliProviders?.run === "function" && providerStatus?.phase === "ready") {
    res = await ctx.cliProviders.run("lighthouse", args, { timeoutMs: 90_000 });
  } else if (ctx.permissions.has("agent.command.run")) {
    res = await ctx.command.run("lighthouse", args, { timeoutMs: 90_000 });
  } else {
    return { fetchedAt, targetUrl, strategy, error: "Missing agent.command.run permission" };
  }

  if (res.exitCode !== 0 || !res.stdout.trim()) {
    return {
      fetchedAt,
      targetUrl,
      strategy,
      error: `Local lighthouse failed (exit ${res.exitCode}): ${res.stderr.trim().slice(0, 200)}`,
    };
  }

  try {
    const json = JSON.parse(res.stdout) as {
      categories?: Record<string, { score?: number }>;
      audits?: Record<string, { numericValue?: number }>;
    };
    return {
      fetchedAt,
      targetUrl,
      strategy,
      lighthouse: {
        performance: Math.round((json.categories?.performance?.score ?? 0) * 100),
        seo: Math.round((json.categories?.seo?.score ?? 0) * 100),
        accessibility: Math.round((json.categories?.accessibility?.score ?? 0) * 100),
        bestPractices: Math.round((json.categories?.["best-practices"]?.score ?? 0) * 100),
        lcpMs: json.audits?.["largest-contentful-paint"]?.numericValue,
        cls: json.audits?.["cumulative-layout-shift"]?.numericValue,
        tbtMs: json.audits?.["total-blocking-time"]?.numericValue,
        fcpMs: json.audits?.["first-contentful-paint"]?.numericValue,
        source: "lighthouse-cli",
      },
    };
  } catch (error) {
    return {
      fetchedAt,
      targetUrl,
      strategy,
      error: `Failed to parse Lighthouse JSON: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
