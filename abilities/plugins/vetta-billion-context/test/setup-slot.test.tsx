import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBillionContext, type BillionContext } from "../src/billion-context";
import { BillionContextSetupSlot } from "../src/features/service/components/billion-context-setup-slot";
import { fixture } from "./helpers";

vi.mock("@vetta-org/plugin-sdk", () => {
  const t = (key: string, values?: { details?: string; count?: number }) => values?.details ? `${key} ${values.details}` : values?.count !== undefined ? `${key} ${values.count}` : key;
  return { useTranslation: () => ({ t }) };
});

let active: BillionContext | undefined;
afterEach(async () => { cleanup(); await active?.dispose(); active = undefined; });

function mount(initial = {}) {
  const f = fixture(initial);
  active = createBillionContext(f.context);
  render(<BillionContextSetupSlot billionContext={active} />);
  return { f, billionContext: active, user: userEvent.setup() };
}

async function fillUpstream(user: ReturnType<typeof userEvent.setup>, values: { name: string; url: string; key: string }) {
  await user.click(await screen.findByRole("button", { name: "upstream.add" }));
  const dialog = await screen.findByRole("dialog");
  await user.type(within(dialog).getByLabelText("upstream.name"), values.name);
  await user.type(within(dialog).getByLabelText("upstream.baseUrl"), values.url);
  await user.type(within(dialog).getByLabelText("upstream.apiKey"), values.key);
  return dialog;
}

describe("Billion Context settings", () => {
  it("shows the service state and the attribution with its link", async () => {
    const { f, user } = mount();

    expect(await screen.findByText("service.phase.ready")).toBeTruthy();
    const link = screen.getByRole("link", { name: "billion-context" });
    expect(link.getAttribute("href")).toBe("https://github.com/ranxianglei/billion-context");
    await user.click(link);
    expect(f.openExternal).toHaveBeenCalledWith("https://github.com/ranxianglei/billion-context");
  });

  it("opens the proxy's dashboard on its current loopback address", async () => {
    const { f, user } = mount();

    await user.click(await screen.findByRole("button", { name: "service.openDashboard" }));

    await waitFor(() => expect(f.openExternal).toHaveBeenCalledWith(`${f.address()}/`));
  });

  it("offers Install and start when the proxy has never been installed, and Stop and Restart when it runs", async () => {
    const stopped = mount({ phase: "stopped", installed: false });
    expect(await screen.findByRole("button", { name: "service.install" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "service.stop" })).toBeNull();
    cleanup(); await stopped.billionContext.dispose();

    const { f, user } = mount();
    await user.click(await screen.findByRole("button", { name: "service.stop" }));
    await waitFor(() => expect(f.services.stop).toHaveBeenCalledWith("proxy"));
    expect(await screen.findByRole("button", { name: "service.start" })).toBeTruthy();
  });

  it("adds an upstream through the form and lists it, publishing its provider", async () => {
    const { f, user } = mount();
    const dialog = await fillUpstream(user, { name: "DeepSeek", url: "https://api.deepseek.com/v1", key: "sk-1" });
    await user.type(within(dialog).getByLabelText("upstream.modelId 1"), "deepseek-chat");
    await user.type(within(dialog).getByLabelText("upstream.contextWindow 1"), "128000");

    await user.click(within(dialog).getByRole("button", { name: "upstream.save" }));

    expect(await screen.findByText("DeepSeek")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    const [provider] = Object.values(f.published());
    expect(provider).toMatchObject({
      displayName: "DeepSeek · Billion Context",
      baseUrl: `${f.address()}/bili/https://api.deepseek.com/v1`,
      contextManagement: "external",
      models: [{ id: "deepseek-chat", contextWindow: 128000 }]
    });
    expect(await screen.findByText("upstream.published 1")).toBeTruthy();
  });

  it("keeps the form open and explains what is missing instead of saving", async () => {
    const { f, user } = mount();
    await user.click(await screen.findByRole("button", { name: "upstream.add" }));
    const dialog = await screen.findByRole("dialog");

    await user.click(within(dialog).getByRole("button", { name: "upstream.save" }));

    expect(await within(dialog).findByText("upstream.error.nameRequired")).toBeTruthy();
    expect(within(dialog).getByText("upstream.error.baseUrlInvalid")).toBeTruthy();
    expect(within(dialog).getByText("upstream.error.keyRequired")).toBeTruthy();
    expect(f.published()).toEqual({});
    expect(f.services.writeDataFile).not.toHaveBeenCalled();
  });

  it("fetches the model list, lets the user pick, and fills the model rows", async () => {
    const { f, user } = mount();
    f.request.mockResolvedValue({ ok: true, status: 200, statusText: "OK", headers: {}, body: { data: [{ id: "m-one" }, { id: "m-two" }] } });
    const dialog = await fillUpstream(user, { name: "Gateway", url: "https://gw.example.com/v1", key: "sk-gw" });

    await user.click(within(dialog).getByRole("button", { name: "upstream.fetchModels" }));
    await user.click(await within(dialog).findByRole("checkbox", { name: "m-two" }));
    await user.click(within(dialog).getByRole("button", { name: "upstream.addSelected 1" }));

    expect((within(dialog).getByLabelText("upstream.modelId 1") as HTMLInputElement).value).toBe("m-two");
    expect(f.request).toHaveBeenCalledWith("proxy", expect.objectContaining({ path: "/bili/https://gw.example.com/v1/models" }));
  });

  it("keeps manual entry available when the upstream cannot list its models", async () => {
    const { f, user } = mount();
    f.request.mockResolvedValue({ ok: false, status: 404, statusText: "Not Found", headers: {}, body: {} });
    const dialog = await fillUpstream(user, { name: "Gateway", url: "https://gw.example.com/v1", key: "sk-gw" });

    await user.click(within(dialog).getByRole("button", { name: "upstream.fetchModels" }));

    expect((await within(dialog).findByText(/upstream\.fetchFailed/u)).textContent).toContain("HTTP 404");
    await user.type(within(dialog).getByLabelText("upstream.modelId 1"), "typed-model");
    await user.click(within(dialog).getByRole("button", { name: "upstream.save" }));
    await screen.findByText("Gateway");
    expect(Object.values(f.published())[0]?.models?.[0]?.id).toBe("typed-model");
  });

  it("disables fetching until the proxy is running", async () => {
    const { user } = mount({ phase: "stopped", installed: true });
    const dialog = await fillUpstream(user, { name: "Gateway", url: "https://gw.example.com/v1", key: "sk-gw" });

    expect((within(dialog).getByRole("button", { name: "upstream.fetchModels" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(dialog).getByText("upstream.fetchNeedsService")).toBeTruthy();
  });

  it("edits an upstream with the saved key kept, and removes it from the list and the model picker", async () => {
    const { f, user } = mount();
    const dialog = await fillUpstream(user, { name: "DeepSeek", url: "https://api.deepseek.com/v1", key: "sk-1" });
    await user.click(within(dialog).getByRole("button", { name: "upstream.save" }));
    await screen.findByText("DeepSeek");

    await user.click(screen.getByRole("button", { name: "upstream.edit DeepSeek" }));
    const editor = await screen.findByRole("dialog");
    const name = within(editor).getByLabelText("upstream.name");
    await user.clear(name);
    await user.type(name, "DeepSeek Work");
    await user.click(within(editor).getByRole("button", { name: "upstream.save" }));
    await screen.findByText("DeepSeek Work");
    expect(Object.values(f.published())[0]).toMatchObject({ displayName: "DeepSeek Work · Billion Context", apiKey: "sk-1" });

    await user.click(screen.getByRole("button", { name: "upstream.remove DeepSeek Work" }));
    await waitFor(() => expect(f.published()).toEqual({}));
    expect(await screen.findByText("upstream.empty")).toBeTruthy();
  });
});
