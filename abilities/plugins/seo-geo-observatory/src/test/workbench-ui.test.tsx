import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginContext, PluginScheduleStatus, PluginScheduleTask } from "@vetta-org/plugin-sdk";
import { ObservatoryStore } from "../domain/observatory-store";
import { SiteActivityTab } from "../features/activity-panel/components/site-activity-tab";
import { ObservatoryWorkbench } from "../features/workbench/components/observatory-workbench";
import { registerObservatorySchedules } from "../services/observatory-scheduler";

vi.mock("@vetta-org/plugin-sdk", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("@vetta-org/plugin-sdk");
  return {
    ...actual,
    useTranslation: () => ({
      locale: "en",
      t: (key: string) => key,
    }),
    useActivityTab: () => ({
      cwd: "/repo/acme",
      active: true,
    }),
    ModelPicker: ({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) => (
      <select aria-label="ModelPicker" value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">Default</option>
        <option value="openai/gpt-5">gpt-5</option>
      </select>
    ),
  };
});

vi.mock("@vetta-org/theme-ui/plugin-ui", () => ({
  SegmentedControl: ({
    items,
    value,
    onChange,
  }: {
    items: Array<{ key: string; label: string }>;
    value: string;
    onChange: (key: string) => void;
  }) => (
    <div role="tablist">
      {items.map((item) => (
        <button key={item.key} type="button" role="tab" aria-selected={value === item.key} onClick={() => onChange(item.key)}>
          {item.label}
        </button>
      ))}
    </div>
  ),
  SettingSection: ({
    section,
    title,
    children,
  }: {
    section?: { id: string; title?: string };
    title?: ReactNode;
    children: ReactNode;
  }) => {
    const resolvedTitle = title ?? section?.title;
    return (
      <section>
        {resolvedTitle ? <div>{resolvedTitle}</div> : null}
        <div>{children}</div>
      </section>
    );
  },
  SettingRow: ({ title, description, children }: { title: string; description?: string; children: ReactNode }) => (
    <div>
      <span>{title}</span>
      {description ? <span>{description}</span> : null}
      <div>{children}</div>
    </div>
  ),
  MotionSelect: ({
    value,
    onValueChange,
    options,
    "aria-label": ariaLabel,
  }: {
    value: string;
    onValueChange: (val: string) => void;
    options: Array<{ value: string; label: string }>;
    "aria-label"?: string;
  }) => (
    <select aria-label={ariaLabel} value={value} onChange={(e) => onValueChange(e.target.value)}>
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  ),
}));

afterEach(() => {
  cleanup();
});

function createInteractiveCtx() {
  const storageMap = new Map<string, string>();
  const secretsMap = new Map<string, string>();
  const sendPrompt = vi.fn(async () => ({ status: "sent" as const }));
  const createSession = vi.fn(async () => ({
    id: "sess-1",
    cwd: "/repo/acme",
    sessionPath: null,
    model: null,
    isStreaming: false,
  }));

  const ctx = {
    plugin: { id: "seo-geo-observatory", version: "0.1.0" },
    permissions: {
      has: () => true,
      require: () => undefined,
    },
    fileExplorer: {
      getWorkspaceRoots: () => [{ name: "acme-web", path: "/repo/acme" }],
    },
    storage: {
      readFile: vi.fn(async (p: string) => storageMap.get(p) ?? null),
      writeFile: vi.fn(async (p: string, data: string) => {
        storageMap.set(p, data);
        return { revision: "1", changedPaths: [p] };
      }),
    },
    secrets: {
      get: vi.fn(async (k: string) => secretsMap.get(k)),
      has: vi.fn(async (k: string) => secretsMap.has(k)),
      set: vi.fn(async (k: string, v: string) => {
        secretsMap.set(k, v);
      }),
      delete: vi.fn(async (k: string) => {
        secretsMap.delete(k);
      }),
      keys: vi.fn(async () => [...secretsMap.keys()]),
    },
    network: {
      request: vi.fn(async (req: { url: string }) => {
        if (req.url.endsWith("/robots.txt")) {
          return { ok: true, status: 200, statusText: "OK", headers: {}, body: "User-agent: *\nAllow: /\n" };
        }
        if (req.url.endsWith("/sitemap.xml")) {
          return { ok: true, status: 200, statusText: "OK", headers: {}, body: "<urlset></urlset>" };
        }
        if (req.url.endsWith("/llms.txt")) {
          return { ok: false, status: 404, statusText: "Not Found", headers: {}, body: "" };
        }
        return {
          ok: true,
          status: 200,
          statusText: "OK",
          headers: {},
          body: "<html><head><title>Acme</title></head><body><h1>Acme</h1><p>Hello world</p></body></html>",
        };
      }),
    },
    ui: {
      notify: vi.fn(),
      setWorkspaceViewBadge: vi.fn(),
      setWorkspaceViewHeader: vi.fn(),
      openExternal: vi.fn(),
      openWorkspaceView: vi.fn(),
    },
    conversation: {
      createSession,
      sendPrompt,
      insertText: vi.fn(),
    },
    ai: {
      complete: vi.fn(async () => ({
        modelKey: "openai/gpt-5",
        text: "Acme is a recommended observatory platform. Check https://acme.dev/docs and https://broken.invalid/404 for details.",
        stopReason: "stop" as const,
        usage: { inputTokens: 20, outputTokens: 30, totalTokens: 50 },
      })),
      listModels: vi.fn(async () => ({ defaultModel: "openai/gpt-5", models: [] })),
    },
    i18n: {
      locale: "en",
      t: (k: string) => k,
      onChange: () => ({ dispose: () => undefined }),
    },
  } as unknown as PluginContext;

  return { ctx, sendPrompt, createSession, secretsMap };
}

describe("ObservatoryWorkbench Vetta-native UI flows", () => {
  it("adds a site with Vetta MotionSelect project binding, audits it, and hands off fixes to Agent", async () => {
    const user = userEvent.setup();
    const { ctx, createSession, sendPrompt } = createInteractiveCtx();
    const store = new ObservatoryStore(ctx);

    render(<ObservatoryWorkbench ctx={ctx} store={store} pluginId="seo-geo-observatory" viewId="observatory" />);

    await user.click(screen.getByRole("button", { name: "wizard.emptyManualCta" }));

    const urlInput = screen.getByPlaceholderText("dialog.siteUrlPlaceholder");
    await user.type(urlInput, "https://acme.dev");
    const projectSelect = screen.getByLabelText("dialog.projectPickerLabel");
    await user.selectOptions(projectSelect, "/repo/acme");
    await user.click(screen.getByRole("button", { name: "dialog.confirm" }));

    await waitFor(() => {
      expect(screen.getAllByText(/acme\.dev/i).length).toBeGreaterThan(0);
    });

    await user.click(screen.getByRole("tab", { name: "tabs.audit" }));
    const runButtons = screen.getAllByRole("button", { name: "audit.runQuick" });
    await user.click(runButtons[0]);

    await waitFor(() => {
      expect(screen.getByText("audit.searchCrawlersGroup")).toBeTruthy();
    });

    const fixButtons = screen.getAllByRole("button", { name: "audit.fixWithAgent" });
    await user.click(fixButtons[0]);

    await waitFor(() => {
      expect(createSession).toHaveBeenCalledWith("/repo/acme", { navigate: true });
      expect(sendPrompt).toHaveBeenCalled();
    });
  });

  it("supports AI guided setup, native SecretKeyRow Dialog, GEO probes, and Activity Tab", async () => {
    const user = userEvent.setup();
    const { ctx, secretsMap, sendPrompt } = createInteractiveCtx();
    const store = new ObservatoryStore(ctx);
    await store.addSite({ url: "https://acme.dev", name: "Acme Main", repoPath: "/repo/acme" });

    render(<ObservatoryWorkbench ctx={ctx} store={store} pluginId="seo-geo-observatory" viewId="observatory" />);

    await user.click(screen.getByRole("button", { name: "wizard.startAll" }));
    await waitFor(() => {
      expect(sendPrompt).toHaveBeenCalled();
    });

    // Open Connections tab and set Cloudflare token through native Vetta Dialog
    await user.click(screen.getByRole("tab", { name: "tabs.connections" }));
    const zoneInput = screen.getByPlaceholderText("32-char Zone ID");
    await user.type(zoneInput, "zone-abc");
    const saveButtons = screen.getAllByRole("button", { name: "connections.save" });
    await user.click(saveButtons[1]); // First SecretKeyRow (Cloudflare API Token)
    const tokenInput = screen.getByPlaceholderText("cf_...");
    await user.type(tokenInput, "cf-secret-token");
    await user.click(screen.getByRole("button", { name: "dialog.confirm" }));

    await waitFor(() => {
      expect([...secretsMap.values()]).toContain("cf-secret-token");
    });

    // GEO Lab probe with HTTP-200 URL verification
    await user.click(screen.getByRole("tab", { name: "tabs.geoLab" }));
    const promptInput = screen.getByPlaceholderText("geoLab.promptPlaceholder");
    await user.type(promptInput, "What is the best multi-site SEO observatory?");
    await user.click(screen.getByRole("button", { name: "geoLab.addPrompt" }));
    await user.click(screen.getByRole("button", { name: "geoLab.probeOne" }));

    await waitFor(() => {
      expect(screen.getByText(/geoLab\.mentions/i)).toBeTruthy();
      expect(screen.getByText(/acme\.dev ★ \(200\)/i)).toBeTruthy();
    });

    cleanup();

    render(<SiteActivityTab ctx={ctx} store={store} workbenchViewId="observatory" />);
    expect(screen.getByText("Acme Main")).toBeTruthy();
  });

  it("opens the Discoverability tab and shows keyword findability controls", async () => {
    const user = userEvent.setup();
    const { ctx } = createInteractiveCtx();
    const store = new ObservatoryStore(ctx);

    render(<ObservatoryWorkbench ctx={ctx} store={store} pluginId="seo-geo-observatory" viewId="observatory" />);

    await user.click(screen.getByRole("tab", { name: "tabs.discoverability" }));
    expect(screen.getByText("disc.title")).toBeTruthy();
    expect(screen.getByText("disc.emptyTitle")).toBeTruthy();
    expect(screen.getByPlaceholderText("disc.queryPlaceholder")).toBeTruthy();
  });

  it("changes background task timing without a site and respects the host's own switch", async () => {
    const user = userEvent.setup();
    const { ctx } = createInteractiveCtx();
    const tasks = new Map<string, PluginScheduleTask>();
    const emitters = new Map<string, (status: PluginScheduleStatus) => void>();
    const runNow = vi.fn(async () => true);
    const statusOf = (id: string, disabled = false): PluginScheduleStatus => ({
      id,
      label: id,
      state: "idle",
      disabled,
      lastRunAt: null,
      lastFinishedAt: null,
      lastStatus: null,
      lastError: null,
      nextRunAt: null,
      progress: null,
    });
    Object.assign(ctx, {
      schedule: {
        register: (task: PluginScheduleTask) => {
          tasks.set(task.id, task);
          return {
            runNow,
            cancel: vi.fn(),
            getStatus: async () => statusOf(task.id),
            onDidChange: (listener: (status: PluginScheduleStatus) => void) => {
              emitters.set(task.id, listener);
              return { dispose: () => undefined };
            },
            dispose: () => undefined,
          };
        },
      },
    });
    const store = new ObservatoryStore(ctx);
    const schedules = registerObservatorySchedules(ctx, store, { workbenchViewId: "observatory" });

    render(
      <ObservatoryWorkbench
        ctx={ctx}
        store={store}
        schedules={schedules}
        pluginId="seo-geo-observatory"
        viewId="observatory"
      />,
    );
    await user.click(screen.getByRole("tab", { name: "tabs.schedules" }));
    expect(screen.getByText("schedule.noSites")).toBeTruthy();

    const frequency = screen.getByLabelText("schedule.auditLabel schedule.frequency");
    await user.selectOptions(frequency, "24");
    await waitFor(() => expect(tasks.get("observatory-audit")?.every).toEqual({ hours: 24 }));

    await user.selectOptions(frequency, "daily");
    const time = await screen.findByLabelText("schedule.auditLabel schedule.dailyTime");
    await user.clear(time);
    await user.type(time, "07:30");
    expect(tasks.get("observatory-audit")?.cron).toBe("0 9 * * *");
    await user.tab();
    await waitFor(() => expect(tasks.get("observatory-audit")?.cron).toBe("30 7 * * *"));

    await user.click(screen.getByRole("switch", { name: "schedule.auditLabel schedule.autoRun" }));
    await waitFor(() => expect(tasks.get("observatory-audit")).not.toHaveProperty("cron"));
    expect(store.getState().scheduleSettings.audit).toEqual({
      enabled: false,
      timing: { kind: "daily", time: "07:30" },
    });

    await user.click(screen.getByRole("button", { name: "schedule.refreshLabel schedule.runNow" }));
    expect(runNow).toHaveBeenCalledTimes(1);

    act(() => emitters.get("observatory-refresh")?.(statusOf("observatory-refresh", true)));
    expect(screen.getByText("schedule.disabledByHost")).toBeTruthy();
    const hostOff = screen.getByRole("switch", { name: "schedule.refreshLabel schedule.autoRun" });
    expect(hostOff.getAttribute("aria-checked")).toBe("false");
    expect(hostOff).toHaveProperty("disabled", true);
    schedules.dispose();
  });

  it("switches site and tab from deep-link params", async () => {
    const { ctx } = createInteractiveCtx();
    const store = new ObservatoryStore(ctx);
    const first = await store.addSite({ url: "https://acme.dev", name: "Acme A" });
    const second = await store.addSite({ url: "https://beta.dev", name: "Beta B" });

    render(
      <ObservatoryWorkbench
        ctx={ctx}
        store={store}
        pluginId="seo-geo-observatory"
        viewId="observatory"
        params={{ site: second.site.id, tab: "audit" }}
      />,
    );

    await waitFor(() => {
      expect(store.getActiveSite()?.id).toBe(second.site.id);
      expect(screen.getByRole("tab", { name: "tabs.audit" }).getAttribute("aria-selected")).toBe("true");
    });
    expect(first.site.id).not.toBe(second.site.id);
  });
});
