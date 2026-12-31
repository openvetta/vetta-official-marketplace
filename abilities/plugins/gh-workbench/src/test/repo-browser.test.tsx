import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ActivityTabLayout } from "@vetta-org/plugin-sdk";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import en from "../../locales/en.json";
import { GhClient } from "../domain/gh-client";
import { WorkbenchStore } from "../domain/workbench-store";
import { CurrentRepoPanel } from "../features/current-repo/components/current-repo-panel";
import { RepoProbeCache } from "../features/current-repo/services/repo-probe-cache";
import { createHandoffService } from "../features/handoff/services/handoff-service";
import { RepoDataCache } from "../features/repo-browser/services/repo-data-cache";
import { WorkbenchView } from "../features/workbench/components/workbench-view";
import type { WorkbenchDeps } from "../shared/state/workbench-deps";
import { createFakeGithub, FakeStorage, issueNode, prNode, type FakeGithub } from "./fake-github";

beforeAll(() => {
    Element.prototype.scrollIntoView ??= () => {};
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.setPointerCapture ??= () => {};
    Element.prototype.releasePointerCapture ??= () => {};
});

// `undefined` is what hosts before Plugin API 2.26 report.
const tab = vi.hoisted(() => ({ layout: undefined as ActivityTabLayout | undefined }));

vi.mock("@vetta-org/plugin-sdk", () => ({
    useTranslation: () => ({
        locale: "en",
        t: (key: string, params?: Record<string, string | number>) => {
            const text = (en as Record<string, string>)[key];
            if (text === undefined) throw new Error(`Missing locale key: ${key}`);
            return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params?.[name] ?? ""));
        },
    }),
    useActivityTab: () => ({ cwd: "/code/app", active: true, layout: tab.layout }),
}));

afterEach(() => {
    cleanup();
    tab.layout = undefined;
});

const closedIssue = (number: number, title: string) => issueNode({ number, title, state: "CLOSED", stateReason: "COMPLETED", closedAt: "2026-11-20T00:00:00Z" });

function makeDeps(fake: FakeGithub, store?: WorkbenchStore): WorkbenchDeps & { store: WorkbenchStore } {
    const gh = new GhClient(fake.run);
    const workbench = store ?? new WorkbenchStore(gh, new FakeStorage());
    return {
        store: workbench,
        probes: new RepoProbeCache(gh),
        repoCache: new RepoDataCache(),
        handoff: createHandoffService(workbench, { createSession: vi.fn(), sendPrompt: vi.fn(async () => ({ status: "sent" })) }, () => "en"),
        notify: vi.fn(),
        openExternal: vi.fn(),
        setHeader: vi.fn((_header: { right?: ReactNode } | null) => {}),
        openWorkbench: vi.fn(),
        insertPrompt: vi.fn(),
    };
}

function sidePanel(configure: (fake: FakeGithub) => void) {
    const fake = createFakeGithub();
    fake.clones["/code/app"] = "acme/app";
    configure(fake);
    const deps = makeDeps(fake);
    const { rerender } = render(<CurrentRepoPanel deps={deps} />);
    const switchLayout = (layout: ActivityTabLayout) => {
        tab.layout = layout;
        rerender(<CurrentRepoPanel deps={deps} />);
    };
    return { fake, deps, switchLayout, user: userEvent.setup() };
}

describe("side panel: every issue and PR of the repository", () => {
    it("switches between open and closed, with repository-wide counts", async () => {
        const { fake, user } = sidePanel((fake) => {
            fake.repoItems = [issueNode({ number: 1, title: "Still broken" }), closedIssue(2, "Fixed crash"), prNode({ number: 3, title: "Old idea", state: "MERGED", closedAt: "2026-11-10T00:00:00Z" })];
        });
        expect(await screen.findByRole("button", { name: /Still broken/ })).toBeTruthy();
        expect(screen.queryByRole("button", { name: /Fixed crash/ })).toBeNull();

        const closed = await screen.findByRole("button", { name: /^Closed\s*2$/ });
        await user.click(closed);
        expect(await screen.findByRole("button", { name: /Fixed crash/ })).toBeTruthy();
        expect(screen.getByRole("button", { name: /Old idea/ })).toBeTruthy();
        expect(screen.getByLabelText(en["state.pr.merged"])).toBeTruthy();
        expect(screen.queryByRole("button", { name: /Still broken/ })).toBeNull();
        expect(fake.searches.at(-1)).toBe("repo:acme/app is:closed sort:updated-desc");
    });

    it("pages through long lists on demand", async () => {
        const { fake, user } = sidePanel((fake) => {
            fake.repoItems = Array.from({ length: 30 }, (_, index) => issueNode({ number: index + 1, title: `Item ${index + 1}` }));
        });
        await screen.findByRole("button", { name: /Item 1\b/ });
        expect(screen.getByText("Showing 25 of 30")).toBeTruthy();
        await user.click(screen.getByRole("button", { name: en["list.loadMore"] }));
        expect(await screen.findByRole("button", { name: /Item 30/ })).toBeTruthy();
        expect(screen.getByText("30 in total")).toBeTruthy();
        expect(screen.queryByRole("button", { name: en["list.loadMore"] })).toBeNull();
        expect(fake.searches).toHaveLength(2);
    });

    it("says why the list failed and recovers on retry", async () => {
        const { fake, user } = sidePanel((fake) => {
            fake.repoItems = [issueNode({ number: 1, title: "Back again" })];
            fake.searchFail = "API rate limit exceeded for user ID 1.";
        });
        const alert = await screen.findByRole("alert");
        expect(within(alert).getByText(en["failure.rate-limit.title"])).toBeTruthy();
        fake.searchFail = undefined;
        await user.click(within(alert).getByRole("button", { name: en["failure.retry"] }));
        expect(await screen.findByRole("button", { name: /Back again/ })).toBeTruthy();
    });

    it("tells an empty repository apart from an empty filter", async () => {
        const { user } = sidePanel((fake) => {
            fake.repoItems = [closedIssue(4, "Done")];
        });
        expect(await screen.findByText(en["list.empty.open.title"])).toBeTruthy();
        await user.type(screen.getByLabelText(en["filter.search"]), "nothing-like-this");
        expect(await screen.findByText(en["list.empty.filtered.title"], {}, { timeout: 2000 })).toBeTruthy();
    });

    it("keeps advanced filters in a popover and shows how many are on", async () => {
        const { fake, user } = sidePanel((fake) => {
            fake.repoItems = [issueNode({ number: 1, title: "Nobody owns this" })];
        });
        await screen.findByRole("button", { name: /Nobody owns this/ });
        await user.click(screen.getByRole("button", { name: en["filter.more"] }));
        await user.click(await screen.findByLabelText(en["filter.assignee"]));
        await user.click(await screen.findByRole("option", { name: en["filter.assignee.none"] }));
        await waitFor(() => expect(fake.searches.at(-1)).toBe("repo:acme/app is:open no:assignee sort:updated-desc"));
        expect(screen.getByRole("button", { name: en["filter.more"] }).textContent).toContain("1");
    });

    it("hands the repository to the workbench", async () => {
        const { deps, user } = sidePanel(() => {});
        await user.click(await screen.findByRole("button", { name: en["repo.browseInWorkbench"] }));
        expect(deps.store.getState().focusRepo).toBe("acme/app");
        expect(deps.openWorkbench).toHaveBeenCalled();
    });
});

describe("standalone mode", () => {
    it("lays filters out on the page and keeps every action of the side panel", async () => {
        tab.layout = "standalone";
        const { fake, deps, user } = sidePanel((fake) => {
            fake.repoItems = [issueNode({ number: 1, title: "Nobody owns this" })];
        });
        await user.click(await screen.findByRole("button", { name: /Nobody owns this/ }));
        expect(deps.store.getState().preview?.item.number).toBe(1);

        expect(screen.queryByRole("button", { name: en["filter.more"] })).toBeNull();
        await user.click(screen.getByLabelText(en["filter.assignee"]));
        await user.click(await screen.findByRole("option", { name: en["filter.assignee.none"] }));
        await waitFor(() => expect(fake.searches.at(-1)).toBe("repo:acme/app is:open no:assignee sort:updated-desc"));

        expect(screen.getByRole("heading", { name: "acme/app" })).toBeTruthy();
        expect(await screen.findByRole("region", { name: en["branch.label"] })).toBeTruthy();
        expect(screen.getByRole("region", { name: en["stats.label"] })).toBeTruthy();
        expect(screen.getByRole("button", { name: en["view.refresh"] })).toBeTruthy();
        await user.click(screen.getByRole("button", { name: en["repo.browseInWorkbench"] }));
        expect(deps.openWorkbench).toHaveBeenCalled();
    });

    it("keeps the search and filters when switching to and from the side panel", async () => {
        const { switchLayout, user } = sidePanel((fake) => {
            fake.repoItems = [issueNode({ number: 1, title: "Still broken" }), closedIssue(2, "Fixed crash")];
        });
        await user.click(await screen.findByRole("button", { name: /^Closed\s*1$/ }));
        await user.type(screen.getByLabelText(en["filter.search"]), "crash");
        for (const layout of ["standalone", "floating", "standalone", "docked"] as const) {
            switchLayout(layout);
            expect((screen.getByLabelText(en["filter.search"]) as HTMLInputElement).value).toBe("crash");
            const states = within(screen.getByLabelText(en["filter.state"]));
            expect(states.getByRole("button", { name: /^Closed/ }).getAttribute("aria-pressed")).toBe("true");
            expect(Boolean(screen.queryByRole("button", { name: en["filter.more"] }))).toBe(layout !== "standalone");
        }
    });
});

describe("workbench: Repositories tab", () => {
    function workbench(configure: (fake: FakeGithub) => void) {
        const fake = createFakeGithub();
        configure(fake);
        const deps = makeDeps(fake);
        render(<WorkbenchView deps={deps} />);
        return { fake, deps, user: userEvent.setup() };
    }

    it("browses any repository with filters, then opens a closed issue that can be reopened", async () => {
        const { fake, deps, user } = workbench((fake) => {
            fake.repoItems = [
                issueNode({ repo: "acme/web", number: 5, title: "Dark mode", labels: { nodes: [{ name: "good first issue", color: "7057ff" }] } }),
                issueNode({ repo: "acme/web", number: 6, title: "Typo" }),
                { ...closedIssue(7, "Login loop"), repository: { nameWithOwner: "acme/web" }, url: "https://github.com/acme/web/issues/7" },
            ];
        });
        await user.click(await screen.findByRole("tab", { name: new RegExp(`^${en["tab.repo"]}`) }));
        expect(screen.getByText(en["repoView.pick.title"])).toBeTruthy();
        await user.type(screen.getByLabelText(en["picker.input"]), "https://github.com/acme/web{Enter}");

        expect(await screen.findByRole("button", { name: /Dark mode/ })).toBeTruthy();
        expect(screen.getByRole("button", { name: /Typo/ })).toBeTruthy();

        await user.click(screen.getByLabelText(en["filter.label"]));
        await user.click(await screen.findByRole("option", { name: "good first issue" }));
        await waitFor(() => expect(screen.queryByRole("button", { name: /Typo/ })).toBeNull());
        expect(fake.searches.at(-1)).toContain('label:"good first issue"');
        await waitFor(() => expect(deps.store.getState().settings.recentRepos).toEqual(["acme/web"]));

        await user.click(screen.getByRole("button", { name: en["filter.reset"] }));
        await user.click(screen.getByRole("button", { name: /^Closed/ }));
        await user.click(await screen.findByRole("button", { name: /Login loop/ }));
        const detail = await screen.findByRole("complementary", { name: en["detail.label"] });
        expect(await within(detail).findByText(en["banner.completed"])).toBeTruthy();
        await user.click(within(detail).getByRole("button", { name: en["write.menu"] }));
        expect(await screen.findByRole("menuitem", { name: en["write.reopen.menu"] })).toBeTruthy();
        expect(screen.queryByRole("menuitem", { name: en["write.close.menu"] })).toBeNull();
    });

    it("explains a repository that does not exist and offers to switch", async () => {
        const { user } = workbench((fake) => {
            fake.missingRepos.add("acme/nope");
        });
        await user.click(await screen.findByRole("tab", { name: new RegExp(`^${en["tab.repo"]}`) }));
        await user.type(screen.getByLabelText(en["picker.input"]), "acme/nope{Enter}");
        const alert = await screen.findByRole("alert");
        expect(within(alert).getByText(en["failure.not-found.title"])).toBeTruthy();
        expect(within(alert).getByRole("button", { name: en["repoView.switch"] })).toBeTruthy();
    });
});
