import { afterEach, describe, expect, it, vi } from "vitest";
import { createBillionContext, type BillionContext } from "../src/billion-context";
import { CLAUDE, DEEPSEEK, fixture } from "./helpers";

const opened: BillionContext[] = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(opened.splice(0).map((billionContext) => billionContext.dispose()));
});

function open(f: ReturnType<typeof fixture>): BillionContext {
  const billionContext = createBillionContext(f.context);
  opened.push(billionContext);
  return billionContext;
}

const GATEWAY = { service: "proxy", path: "/bili/{baseUrl}", contextManagement: "external" };

describe("switching a provider on", () => {
  it("installs and starts the service, writes every model's window, then routes the provider through it", async () => {
    const f = fixture({ status: { phase: "stopped", installed: true }, providers: [DEEPSEEK, CLAUDE] });
    const billionContext = open(f);

    await expect(billionContext.setProviderEnabled("deepseek", true)).resolves.toBe(true);

    expect(f.services.start).toHaveBeenCalledWith("proxy");
    expect(f.setProviderGateway).toHaveBeenCalledWith("deepseek", GATEWAY);
    expect(f.isSwitchedOn("deepseek")).toBe(true);
    // Every listed provider is written, switched on or not, keyed by base URL without the trailing slash.
    expect(f.proxyConfig()?.providers).toEqual({
      "https://api.anthropic.com": { models: { "claude-sonnet": { context: 200000, output: 64000 } } },
      "https://api.deepseek.com/v1": {
        models: { "deepseek-chat": { context: 128000, output: 8192 }, "deepseek-reasoner": { context: 64000 } }
      }
    });
    expect(billionContext.providers?.find((provider) => provider.id === "deepseek")?.gateway).toEqual(GATEWAY);
  });

  it("leaves the switch off when the user declines Vetta's confirmation", async () => {
    const f = fixture({ status: { phase: "stopped", installed: true }, providers: [DEEPSEEK], storage: { "settings.json": '{"schemaVersion":1,"autoStart":false}' } });
    f.declineConfirmation();
    const billionContext = open(f);

    await expect(billionContext.setProviderEnabled("deepseek", true)).resolves.toBe(false);

    expect(f.isSwitchedOn("deepseek")).toBe(false);
    expect(billionContext.providers?.[0]?.gateway).toBeUndefined();
    // A refusal is not a request for the service, so an earlier Stop still holds.
    expect(f.storage.get("settings.json")).toContain('"autoStart":false');
  });

  it("switches a provider off without touching the service", async () => {
    const f = fixture({ providers: [DEEPSEEK], switchedOn: ["deepseek"] });
    const billionContext = open(f);

    await expect(billionContext.setProviderEnabled("deepseek", false)).resolves.toBe(false);

    expect(f.setProviderGateway).toHaveBeenCalledWith("deepseek", null);
    expect(f.isSwitchedOn("deepseek")).toBe(false);
    expect(f.services.stop).not.toHaveBeenCalled();
  });

  it("does not route the provider when the service fails to start", async () => {
    const f = fixture({ status: { phase: "stopped", installed: true }, providers: [DEEPSEEK] });
    f.services.start.mockImplementationOnce(async () => f.setStatus({ phase: "failed", message: "port in use" }));
    const billionContext = open(f);

    await expect(billionContext.setProviderEnabled("deepseek", true)).rejects.toThrow("port in use");
    expect(f.setProviderGateway).not.toHaveBeenCalled();
  });
});

describe("when Vetta starts the plugin", () => {
  it("starts the service when a provider is switched on", async () => {
    const f = fixture({ status: { phase: "stopped", installed: true }, providers: [DEEPSEEK], switchedOn: ["deepseek"] });

    await open(f).resume();

    expect(f.services.start).toHaveBeenCalledTimes(1);
  });

  it("leaves the service stopped when no provider is switched on", async () => {
    const f = fixture({ status: { phase: "stopped", installed: true }, providers: [DEEPSEEK] });

    await open(f).resume();

    expect(f.services.start).not.toHaveBeenCalled();
  });

  it("honours Stop until the user starts the service or switches a provider on again", async () => {
    const f = fixture({ providers: [DEEPSEEK, CLAUDE], switchedOn: ["deepseek"] });
    await open(f).stopService();

    await open(f).resume();
    expect(f.services.start).not.toHaveBeenCalled();

    await open(f).setProviderEnabled("anthropic", true);
    f.services.start.mockClear();
    f.setStatus({ phase: "stopped" });
    await open(f).resume();
    expect(f.services.start).toHaveBeenCalledTimes(1);
  });
});

describe("keeping the proxy in step with Vetta", () => {
  it("rewrites the windows and reloads the running proxy when the provider list changes", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const f = fixture({ providers: [DEEPSEEK], switchedOn: ["deepseek"] });
    await open(f).resume();
    await vi.waitFor(() => expect(f.reloads()).toBe(1));
    expect(Object.keys(f.proxyConfig()?.providers ?? {})).toEqual(["https://api.deepseek.com/v1"]);

    f.setProviders([DEEPSEEK, CLAUDE]);
    vi.advanceTimersByTime(60_000);

    await vi.waitFor(() => expect(f.reloads()).toBe(2));
    expect(f.proxyConfig()?.providers["https://api.anthropic.com"]).toEqual({ models: { "claude-sonnet": { context: 200000, output: 64000 } } });
    expect(f.services.restart).not.toHaveBeenCalled();
  });

  it("does not reload when nothing changed", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const f = fixture({ providers: [DEEPSEEK], switchedOn: ["deepseek"] });
    await open(f).resume();
    await vi.waitFor(() => expect(f.reloads()).toBe(1));

    const reads = f.listGatewayProviders.mock.calls.length;
    vi.advanceTimersByTime(60_000);
    await vi.waitFor(() => expect(f.listGatewayProviders.mock.calls.length).toBeGreaterThan(reads));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(f.reloads()).toBe(1);
  });
});
