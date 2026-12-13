import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const t = (key: string, values?: Record<string, unknown>) =>
  values && "count" in values ? `${key}:${String(values.count)}` : key;

vi.mock("@vetta-org/plugin-sdk", () => ({
  useTranslation: () => ({ t })
}));

import { DEFAULT_SETTINGS } from "../domain/settings";
import { WebAccessSettingsView } from "../features/settings/components/web-access-settings-view";
import type { NetworkCall, NetworkResult } from "../services/network";
import { createSettingsStore, type SettingsBackend } from "../services/settings-store";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function memoryBackend(initial: Record<string, string> = {}) {
  const files = new Map<string, string>(Object.entries(initial));
  const secrets = new Map<string, string>();
  const backend: SettingsBackend = {
    storage: {
      readFile: async (path) => files.get(path) ?? null,
      writeFile: async (path, content) => {
        files.set(path, content);
      }
    },
    secrets: {
      get: async (key) => secrets.get(key),
      set: async (key, value) => {
        secrets.set(key, value);
      },
      delete: async (key) => {
        secrets.delete(key);
      },
      keys: async () => [...secrets.keys()]
    }
  };
  return { backend, files, secrets };
}

const ok = (body: string, headers: Record<string, string> = {}): NetworkResult => ({
  ok: true,
  status: 200,
  statusText: "OK",
  headers,
  body
});

/** Stands in for the free Exa endpoint so the page can be rendered without network. */
async function fakeSearch(call: NetworkCall): Promise<NetworkResult> {
  if ((call.json as { method?: string } | undefined)?.method === "initialize") {
    return ok('event: message\ndata: {"result":{}}\n\n', { "mcp-session-id": "s" });
  }
  return ok(
    'event: message\ndata: {"result":{"content":[{"type":"text","text":"Title: Vetta docs\\nURL: https://docs.openvetta.com\\nHighlights:\\nHow it works."}]}}\n\n'
  );
}

/** The provider picker is the host settings dropdown; its trigger is labelled by the row. */
const providerTrigger = () => screen.getByRole("button", { name: "settings.search.provider" });

async function chooseProvider(label: string) {
  const user = userEvent.setup();
  await user.click(providerTrigger());
  await user.click(await screen.findByText(label));
}

const savedSettings = (files: Map<string, string>) =>
  JSON.parse(files.get("settings.json") ?? "{}") as Record<string, unknown>;

/** The host setting row that carries `title`, located by walking up to the element that holds its control. */
function settingRow(title: string): HTMLElement {
  let row: HTMLElement | null = screen.getByTitle(title);
  while (row && !within(row).queryByRole("button")) row = row.parentElement;
  if (!row) throw new Error(`No setting row titled ${title}`);
  return row;
}

describe("Web Access settings page", () => {
  it("saves each edit immediately, without a save button", async () => {
    const { backend, files, secrets } = memoryBackend();
    const store = createSettingsStore(backend);
    render(<WebAccessSettingsView store={store} call={fakeSearch} notify={vi.fn()} />);

    await screen.findByRole("button", { name: "settings.search.provider" });
    expect(providerTrigger().textContent).toContain("provider.auto");
    // Nothing to press: the page persists edits on its own.
    expect(screen.queryByRole("button", { name: /settings\.save/u })).toBeNull();

    await chooseProvider("provider.brave · settings.badge.key");
    await waitFor(() => expect(savedSettings(files).searchProvider).toBe("brave"));

    const count = screen.getByLabelText(/^settings\.search\.count$/u);
    fireEvent.change(count, { target: { value: "3" } });
    fireEvent.blur(count);
    await waitFor(() => expect(savedSettings(files).resultCount).toBe(3));

    const user = userEvent.setup();
    await user.click(screen.getAllByRole("button", { name: "settings.key.add" })[0]);
    await user.type(screen.getByPlaceholderText("settings.key.placeholder"), "secret-key");
    await user.click(screen.getByRole("button", { name: "settings.key.save" }));
    await waitFor(() => expect(secrets.get("exaApiKey")).toBe("secret-key"));
    await screen.findByText("settings.key.saved");

    // A saved key never leaks into the settings file.
    expect(files.get("settings.json")).not.toContain("secret-key");
  });

  it("keeps the last edit even when the page is left inside the write window", async () => {
    const { backend, files } = memoryBackend();
    const store = createSettingsStore(backend);
    const view = render(<WebAccessSettingsView store={store} call={fakeSearch} notify={vi.fn()} />);

    await screen.findByRole("button", { name: "settings.search.provider" });
    await chooseProvider("provider.tavily · settings.badge.key");
    view.unmount();

    await waitFor(() => expect(savedSettings(files).searchProvider).toBe("tavily"));
  });

  it("runs a real query from the page and shows the answers", async () => {
    const { backend } = memoryBackend();
    const store = createSettingsStore(backend);
    render(<WebAccessSettingsView store={store} call={fakeSearch} notify={vi.fn()} />);

    const user = userEvent.setup();
    await screen.findByRole("button", { name: "settings.test.run" });
    await user.click(screen.getByRole("button", { name: "settings.test.run" }));

    await screen.findByText("Vetta docs");
    expect(screen.getByText("Exa (free)")).toBeTruthy();
    expect(screen.getByText("settings.test.count:1")).toBeTruthy();
    expect(screen.getByText("docs.openvetta.com")).toBeTruthy();
  });

  it("shows the provider's reason when a test search fails", async () => {
    const { backend } = memoryBackend({ "settings.json": JSON.stringify({ ...DEFAULT_SETTINGS, searchProvider: "brave" }) });
    const store = createSettingsStore(backend);
    const failing = async (call: NetworkCall): Promise<NetworkResult> =>
      call.url.includes("brave")
        ? { ok: false, status: 401, statusText: "Unauthorized", headers: {}, body: '{"message":"bad key"}' }
        : ok("");
    render(<WebAccessSettingsView store={store} call={failing} notify={vi.fn()} />);

    const user = userEvent.setup();
    await waitFor(() => expect(providerTrigger().textContent).toContain("provider.brave"));
    await user.click(screen.getByRole("button", { name: "settings.test.run" }));

    await screen.findByText(/settings.test.failed/u);
    expect(document.body.textContent).toContain("Brave Search needs an API key");
  });

  it("reveals the SearXNG address only when it can be used", async () => {
    const { backend } = memoryBackend();
    const store = createSettingsStore(backend);
    render(<WebAccessSettingsView store={store} call={fakeSearch} notify={vi.fn()} />);

    await screen.findByRole("button", { name: "settings.search.provider" });
    expect(screen.queryByLabelText(/settings\.search\.searxngUrl/u)).toBeTruthy();

    await chooseProvider("provider.brave · settings.badge.key");
    await waitFor(() => expect(screen.queryByLabelText(/settings\.search\.searxngUrl/u)).toBeNull());
  });

  it("sets up DeepSeek for search and page reading, then searches with it", async () => {
    const { backend, files, secrets } = memoryBackend();
    const store = createSettingsStore(backend);
    const deepseekSearch = async (call: NetworkCall): Promise<NetworkResult> =>
      call.url === "https://api.deepseek.com/v1/tools/search"
        ? ok(JSON.stringify({ results: [{ title: "DeepSeek result", url: "https://example.com/ds", snippet: "s", summary: "Found it." }] }))
        : fakeSearch(call);
    render(<WebAccessSettingsView store={store} call={deepseekSearch} notify={vi.fn()} />);

    await screen.findByRole("button", { name: "settings.search.provider" });
    const user = userEvent.setup();
    await user.click(within(settingRow("provider.deepseek")).getByRole("button", { name: "settings.key.add" }));
    await user.type(screen.getByPlaceholderText("settings.key.placeholder"), "ds-key");
    await user.click(screen.getByRole("button", { name: "settings.key.save" }));
    await waitFor(() => expect(secrets.get("deepseekApiKey")).toBe("ds-key"));

    await chooseProvider("provider.deepseek · settings.badge.key");
    await user.click(screen.getByRole("button", { name: "settings.fetch.mode" }));
    await user.click(await screen.findByText("settings.fetch.mode.deepseek"));
    await waitFor(() => expect(savedSettings(files)).toMatchObject({ searchProvider: "deepseek", fetchMode: "deepseek" }));
    expect(screen.getByText("settings.fetch.mode.hint.deepseek")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "settings.test.run" }));
    await screen.findByText("DeepSeek result");
    expect(screen.getByText("DeepSeek")).toBeTruthy();
    expect(files.get("settings.json")).not.toContain("ds-key");
  });

  it("selects Keenable for search and page reading without a key, then searches with it", async () => {
    const { backend, files, secrets } = memoryBackend();
    const store = createSettingsStore(backend);
    const keenableSearch = async (call: NetworkCall): Promise<NetworkResult> =>
      call.url === "https://api.keenable.ai/v1/search/public"
        ? ok(JSON.stringify({ results: [{ title: "Keenable result", url: "https://example.com/kn", description: "", snippet: "Found it." }] }))
        : fakeSearch(call);
    render(<WebAccessSettingsView store={store} call={keenableSearch} notify={vi.fn()} />);

    await screen.findByRole("button", { name: "settings.search.provider" });
    const user = userEvent.setup();
    expect(within(settingRow("provider.keenable")).getByText("settings.key.optional")).toBeTruthy();

    await chooseProvider("provider.keenable · settings.badge.free");
    await user.click(screen.getByRole("button", { name: "settings.fetch.mode" }));
    await user.click(await screen.findByText("settings.fetch.mode.keenable"));
    await waitFor(() => expect(savedSettings(files)).toMatchObject({ searchProvider: "keenable", fetchMode: "keenable" }));
    expect(screen.getByText("settings.fetch.mode.hint.keenable")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "settings.test.run" }));
    await screen.findByText("Keenable result");
    expect(screen.getByText("Keenable")).toBeTruthy();
    expect(secrets.size).toBe(0);
  });

  it("drives both numeric settings through the host stepper", async () => {
    const { backend } = memoryBackend();
    const store = createSettingsStore(backend);
    render(<WebAccessSettingsView store={store} call={fakeSearch} notify={vi.fn()} />);

    await screen.findByRole("button", { name: "settings.search.provider" });
    for (const label of ["settings.search.count", "settings.fetch.maxChars"]) {
      const input = screen.getByLabelText(new RegExp(`^${label}$`, "u"));
      expect(input.closest("[data-slot='stepper']")).toBeTruthy();
    }
  });
});
