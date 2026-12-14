import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBillionContext, type BillionContext } from "../src/billion-context";
import { BillionContextWorkspaceView } from "../src/features/workspace/components/billion-context-workspace-view";
import { CLAUDE, DEEPSEEK, fixture } from "./helpers";

vi.mock("@vetta-org/plugin-sdk", () => {
  const t = (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${Object.values(values).join(" ")}` : key;
  return { useTranslation: () => ({ t }) };
});

let active: BillionContext | undefined;
afterEach(async () => { cleanup(); await active?.dispose(); active = undefined; });

function mount(options: Parameters<typeof fixture>[0]) {
  const f = fixture(options);
  active = createBillionContext(f.context);
  render(<BillionContextWorkspaceView billionContext={active} />);
  return { f, user: userEvent.setup() };
}

async function providerRow(name: string): Promise<HTMLElement> {
  const toggle = await screen.findByRole("switch", { name: `provider.toggle ${name}` });
  return toggle.closest("li")!;
}

describe("providers", () => {
  it("shows each provider's model count and switch", async () => {
    mount({ providers: [DEEPSEEK, CLAUDE], switchedOn: ["deepseek"] });

    const deepseek = await providerRow("DeepSeek");
    expect(within(deepseek).getByText("provider.models.other 2")).toBeTruthy();
    expect(within(deepseek).getByRole("switch").getAttribute("aria-checked")).toBe("true");
    const claude = await providerRow("Anthropic");
    expect(within(claude).getByText("provider.models.one 1")).toBeTruthy();
    expect(within(claude).getByRole("switch").getAttribute("aria-checked")).toBe("false");
  });

  it("says where each provider's requests go: compressed, straight through while stopped, or off", async () => {
    const running = mount({ providers: [DEEPSEEK, CLAUDE], switchedOn: ["deepseek"] });
    expect(await within(await providerRow("DeepSeek")).findByText("provider.state.compressing")).toBeTruthy();
    expect(within(await providerRow("Anthropic")).getByText("provider.state.off")).toBeTruthy();

    running.f.setStatus({ phase: "stopped" });

    expect(await within(await providerRow("DeepSeek")).findByText("provider.state.direct")).toBeTruthy();
    expect(screen.getByText("service.directNotice.one 1")).toBeTruthy();
  });

  it("switches a provider on and shows it compressing", async () => {
    const { f, user } = mount({ status: { phase: "stopped" }, providers: [DEEPSEEK] });

    await user.click(await screen.findByRole("switch", { name: "provider.toggle DeepSeek" }));

    expect(await within(await providerRow("DeepSeek")).findByText("provider.state.compressing")).toBeTruthy();
    expect(f.services.start).toHaveBeenCalledWith("proxy");
    expect(f.isSwitchedOn("deepseek")).toBe(true);
  });

  it("keeps the switch off when the user declines Vetta's confirmation", async () => {
    const { f, user } = mount({ providers: [DEEPSEEK] });
    f.declineConfirmation();

    await user.click(await screen.findByRole("switch", { name: "provider.toggle DeepSeek" }));

    await waitFor(() => expect(f.setProviderGateway).toHaveBeenCalled());
    const row = await providerRow("DeepSeek");
    await waitFor(() => expect(within(row).getByRole("switch").hasAttribute("disabled")).toBe(false));
    expect(within(row).getByRole("switch").getAttribute("aria-checked")).toBe("false");
    expect(within(row).getByText("provider.state.off")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("switches a provider off", async () => {
    const { f, user } = mount({ providers: [DEEPSEEK], switchedOn: ["deepseek"] });

    await user.click(await screen.findByRole("switch", { name: "provider.toggle DeepSeek" }));

    expect(await within(await providerRow("DeepSeek")).findByText("provider.state.off")).toBeTruthy();
    expect(f.isSwitchedOn("deepseek")).toBe(false);
  });

  it("tells the user to add a provider in Vetta first when there is none", async () => {
    mount({ providers: [] });

    expect(await screen.findByText("provider.empty.title")).toBeTruthy();
    expect(screen.getByText("provider.empty.hint")).toBeTruthy();
    expect(screen.getByText("provider.unlisted")).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
  });
});

describe("service", () => {
  it("offers Install and start before the service is installed", async () => {
    mount({ status: { phase: "stopped", installed: false }, providers: [] });

    expect(await screen.findByRole("button", { name: "service.install" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "service.stop" })).toBeNull();
  });

  it("shows the version, and stops the service so it stays stopped", async () => {
    const { f, user } = mount({ providers: [] });

    expect(await screen.findByText("service.version 0.1.219")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "service.stop" }));

    await waitFor(() => expect(f.services.stop).toHaveBeenCalledWith("proxy"));
    expect(await screen.findByRole("button", { name: "service.start" })).toBeTruthy();
    expect(f.storage.get("settings.json")).toContain('"autoStart":false');
  });
});

describe("activity", () => {
  it("shows the totals and the recent conversations the proxy reports", async () => {
    mount({ providers: [DEEPSEEK], switchedOn: ["deepseek"] });

    const totals = await screen.findByText("activity.total.sent");
    const list = totals.closest("dl")!;
    expect(within(list).getByText("133k")).toBeTruthy();
    expect(within(list).getByText("8k")).toBeTruthy();
    expect(within(list).getByText("14")).toBeTruthy();
    expect(screen.getByText("Background note 1…")).toBeTruthy();
    expect(screen.getByText("mock-model")).toBeTruthy();
    expect(screen.getByText(/activity\.session\.context 14\.5k 40k/u)).toBeTruthy();
  });

  it("says when nothing has gone through the proxy yet", async () => {
    const f = fixture({ providers: [DEEPSEEK] });
    f.setOverview({ overview: { sessions: 0, requests: 0, inputTokens: 0, grossSavedTotal: 0, foldsTotal: 0, recent: [] } });
    active = createBillionContext(f.context);
    render(<BillionContextWorkspaceView billionContext={active} />);

    expect(await screen.findByText("activity.empty")).toBeTruthy();
  });

  it("asks for the service instead of reading activity while it is stopped", async () => {
    const { f } = mount({ status: { phase: "stopped" }, providers: [DEEPSEEK] });

    expect(await screen.findByText("activity.stopped")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "activity.openDashboard" })).toBeNull();
    expect(f.request.mock.calls.some(([, req]) => req.path === "/__bili/overview")).toBe(false);
  });

  it("opens the full dashboard on the service's current address", async () => {
    const { f, user } = mount({ providers: [] });

    await user.click(await screen.findByRole("button", { name: "activity.openDashboard" }));

    await waitFor(() => expect(f.ui.openExternal).toHaveBeenCalledWith(`${f.address()}/`));
  });

  it("credits billion-context with a working link", async () => {
    const { f, user } = mount({ providers: [] });

    const link = screen.getByRole("link", { name: "billion-context" });
    expect(link.getAttribute("href")).toBe("https://github.com/ranxianglei/billion-context");
    await user.click(link);
    expect(f.ui.openExternal).toHaveBeenCalledWith("https://github.com/ranxianglei/billion-context");
  });
});
