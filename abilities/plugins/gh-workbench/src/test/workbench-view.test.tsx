import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import en from "../../locales/en.json";
import { GhClient } from "../domain/gh-client";
import { WorkbenchStore } from "../domain/workbench-store";
import { RepoProbeCache } from "../features/current-repo/services/repo-probe-cache";
import { RepoDataCache } from "../features/repo-browser/services/repo-data-cache";
import { createHandoffService } from "../features/handoff/services/handoff-service";
import { WorkbenchView } from "../features/workbench/components/workbench-view";
import type { WorkbenchDeps } from "../shared/state/workbench-deps";
import { createFakeGithub, FakeStorage, issueNode, prNode, type FakeGithub } from "./fake-github";

beforeAll(() => {
    Element.prototype.scrollIntoView ??= () => {};
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.setPointerCapture ??= () => {};
    Element.prototype.releasePointerCapture ??= () => {};
});

// Resolve catalog keys against locales/en.json so a missing key fails the test.
vi.mock("@vetta-org/plugin-sdk", () => ({
    useTranslation: () => ({
        locale: "en",
        t: (key: string, params?: Record<string, string | number>) => {
            const text = (en as Record<string, string>)[key];
            if (text === undefined) throw new Error(`Missing locale key: ${key}`);
            return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params?.[name] ?? ""));
        },
    }),
    useActivityTab: () => ({ cwd: null, active: true }),
}));

afterEach(cleanup);

let headerRight: ReactNode = null;

function setup(configure: (fake: FakeGithub) => void) {
    const fake = createFakeGithub();
    configure(fake);
    const gh = new GhClient(fake.run);
    const store = new WorkbenchStore(gh, new FakeStorage());
    const conversation = {
        createSession: vi.fn(async () => ({})),
        sendPrompt: vi.fn(async () => ({ status: "sent" })),
    };
    const notify = vi.fn();
    const deps: WorkbenchDeps = {
        store,
        probes: new RepoProbeCache(gh),
        repoCache: new RepoDataCache(),
        handoff: createHandoffService(store, conversation, () => "en"),
        notify,
        openExternal: vi.fn(),
        setHeader: vi.fn((header: { right?: unknown } | null) => {
            headerRight = (header?.right as ReactNode) ?? null;
        }),
        openWorkbench: vi.fn(),
        insertPrompt: vi.fn(),
    };
    render(<WorkbenchView deps={deps} />);
    return { fake, store, conversation, notify, user: userEvent.setup() };
}

describe("GitHub Workbench page", () => {
    it("guides the user to sign in when gh is not logged in", async () => {
        setup((fake) => {
            fake.fail = { stderr: "not logged in. Run gh auth login" };
        });
        expect(await screen.findByText(en["connect.login.title"])).toBeTruthy();
        expect(screen.getByText("gh auth login")).toBeTruthy();
    });

    it("opens a review request, asks for the clone once, then hands it to the AI", async () => {
        const { fake, store, conversation, user } = setup((fake) => {
            fake.inbox.review = [prNode({ number: 98, title: "Add NixOS support" })];
            fake.clones["/code/app"] = "acme/app";
        });
        const inbox = await screen.findByRole("region", { name: en["inbox.section.review"] });
        await user.click(within(inbox).getByRole("button", { name: /Add NixOS support/ }));

        // Detail pane loads checks for the PR head.
        const detail = await screen.findByRole("complementary", { name: en["detail.label"] });
        expect(await within(detail).findByText("test")).toBeTruthy();

        await user.click(within(detail).getByRole("button", { name: en["handoff.review"] }));
        const dialog = await screen.findByRole("dialog");
        await user.type(within(dialog).getByLabelText(en["location.path"]), "/code/app");
        await user.click(within(dialog).getByRole("button", { name: en["location.useExisting"] }));

        await waitFor(() => expect(conversation.sendPrompt).toHaveBeenCalledTimes(1));
        expect(conversation.createSession).toHaveBeenCalledWith("/code/app");
        const prompt = (conversation.sendPrompt.mock.calls[0] as unknown as [string])[0];
        expect(prompt).toContain("gh pr checkout 98");
        expect(prompt).not.toContain("gh repo clone");
        expect(store.repoPath("acme/app")).toBe("/code/app");

        // The second hand-off goes straight to the remembered clone.
        await user.click(within(detail).getByRole("button", { name: en["handoff.draft-reply"] }));
        await waitFor(() => expect(conversation.sendPrompt).toHaveBeenCalledTimes(2));
        expect(conversation.createSession).toHaveBeenLastCalledWith("/code/app");
        expect(fake.calls.some((call) => call.args.includes("review"))).toBe(false);
    });

    it("runs a write action only after the user confirms it", async () => {
        const { fake, notify, user } = setup((fake) => {
            fake.inbox.mentions = [issueNode({ number: 12, title: "Crash on start" })];
        });
        await user.click(await screen.findByRole("button", { name: /Crash on start/ }));
        const detail = await screen.findByRole("complementary", { name: en["detail.label"] });
        await within(detail).findByText("Body text");

        await user.click(within(detail).getByRole("button", { name: en["write.menu"] }));
        await user.click(await screen.findByRole("menuitem", { name: en["write.comment.menu"] }));
        const dialog = await screen.findByRole("dialog");
        await user.type(within(dialog).getByLabelText(en["write.body"]), "Thanks, looking into it");
        expect(fake.calls.some((call) => call.args[1] === "comment")).toBe(false);

        await user.click(within(dialog).getByRole("button", { name: en["write.comment.confirm"] }));
        await waitFor(() =>
            expect(fake.calls).toContainEqual(expect.objectContaining({ args: ["issue", "comment", "12", "-R", "acme/app", "-b", "Thanks, looking into it"] })),
        );
        expect(notify).toHaveBeenCalledWith(expect.objectContaining({ variant: "success" }));
    });

    it("filters the repository board", async () => {
        const { user } = setup((fake) => {
            fake.inbox.board = [prNode({ number: 1, title: "Fast path" }), issueNode({ number: 2, title: "Slow startup" })];
        });
        await user.click(await screen.findByRole("tab", { name: new RegExp(`^${en["tab.board"]}`) }));
        await user.type(screen.getByLabelText(en["board.search"]), "slow");
        expect(screen.getByRole("button", { name: /Slow startup/ })).toBeTruthy();
        expect(screen.queryByRole("button", { name: /Fast path/ })).toBeNull();
    });

    it("saves settings from the sectioned dialog without a save button", async () => {
        const { store, user } = setup(() => {});
        await screen.findByText(en["inbox.empty.title"]);
        const header = render(<>{headerRight}</>);
        await user.click(within(header.container).getByRole("button", { name: en["settings.title"] }));
        const dialog = await screen.findByRole("dialog");

        // Every section is visible at once, side by side.
        for (const name of ["settings.nav.scope", "settings.nav.clones", "settings.nav.updates", "settings.nav.digest", "settings.mappings"]) {
            expect(within(dialog).getByRole("region", { name: en[name as keyof typeof en] })).toBeTruthy();
        }

        await user.type(within(dialog).getByLabelText(en["settings.scopes"]), "acme");
        // Leaving the field saves it.
        await user.click(within(dialog).getByLabelText(en["settings.roots"]));
        await waitFor(() => expect(store.getState().settings.scopes).toEqual(["acme"]));

        await user.type(within(dialog).getByLabelText(en["settings.roots"]), "/code");
        await user.click(within(dialog).getByRole("button", { name: en["settings.done"] }));
        await waitFor(() => expect(store.getState().settings.codeRoots).toEqual(["/code"]));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    it("never opens an item in another repository's folder and guides the user instead", async () => {
        const { store, conversation, user } = setup((fake) => {
            fake.inbox.mentions = [issueNode({ number: 24, repo: "bent/transok", title: "NAT support" })];
            fake.clones["/code/vetta"] = "openvetta/open-vetta";
        });
        await store.setRepoPath("openvetta/open-vetta", "/code/vetta");
        await user.click(await screen.findByRole("button", { name: /NAT support/ }));
        const detail = await screen.findByRole("complementary", { name: en["detail.label"] });
        await user.click(within(detail).getByRole("button", { name: en["handoff.draft-reply"] }));

        const dialog = await screen.findByRole("dialog");
        expect(within(dialog).getByText(en["location.title"].replace("{{repo}}", "bent/transok"))).toBeTruthy();
        expect(conversation.createSession).not.toHaveBeenCalled();

        // Pointing at the wrong clone is refused with a reason.
        await user.type(within(dialog).getByLabelText(en["location.path"]), "/code/vetta");
        await user.click(within(dialog).getByRole("button", { name: en["location.useExisting"] }));
        expect((await within(dialog).findByRole("alert")).textContent).toContain("openvetta/open-vetta");
        expect(conversation.createSession).not.toHaveBeenCalled();
    });

    it("clones a missing repository and starts the conversation inside it", async () => {
        const { fake, store, conversation, user } = setup((fake) => {
            fake.inbox.mentions = [issueNode({ number: 24, repo: "bent/transok", title: "NAT support" })];
            fake.directories.add("/code");
        });
        await user.click(await screen.findByRole("button", { name: /NAT support/ }));
        const detail = await screen.findByRole("complementary", { name: en["detail.label"] });
        await user.click(within(detail).getByRole("button", { name: en["handoff.issue.triage"] }));

        const dialog = await screen.findByRole("dialog");
        await user.click(within(dialog).getByRole("radio", { name: new RegExp(en["location.mode.clone"]) }));
        await user.type(within(dialog).getByLabelText(en["location.parent"]), "/code");
        expect(within(dialog).getByText("/code/transok")).toBeTruthy();
        await user.click(within(dialog).getByRole("button", { name: en["location.clone"] }));

        await waitFor(() => expect(conversation.createSession).toHaveBeenCalledWith("/code/transok"));
        expect(fake.calls).toContainEqual(expect.objectContaining({ file: "gh", args: ["repo", "clone", "bent/transok", "/code/transok"] }));
        expect(store.repoPath("bent/transok")).toBe("/code/transok");
    });

    it("finds a clone under the code folders without asking", async () => {
        const { store, conversation, user } = setup((fake) => {
            fake.inbox.mentions = [issueNode({ number: 24, repo: "bent/transok", title: "NAT support" })];
            fake.clones["/code/tools/transok"] = "bent/transok";
        });
        await store.updateSettings({ codeRoots: ["/code"] });
        await user.click(await screen.findByRole("button", { name: /NAT support/ }));
        const detail = await screen.findByRole("complementary", { name: en["detail.label"] });
        await user.click(within(detail).getByRole("button", { name: en["handoff.draft-reply"] }));
        await waitFor(() => expect(conversation.createSession).toHaveBeenCalledWith("/code/tools/transok"));
        expect(screen.queryByRole("dialog")).toBeNull();
    });
});
