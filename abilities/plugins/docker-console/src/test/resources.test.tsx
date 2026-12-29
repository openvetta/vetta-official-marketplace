import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContainerSummary, DiskUsage, NetworkSummary } from "../domain/docker-types";
import { ResourcesPage } from "../features/resources/components/resources-page";
import { cleanupPlan, imageReference, parseReclaimedSpace, shortImageId, totalReclaimable } from "../features/resources/services/cleanup-plan";
import { storageBreakdown } from "../features/resources/services/storage-breakdown";
import { formatDiskBytes } from "../shared/formatters/quantities";
import { container, id } from "./fake-docker";
import { createHost, HostFrame, zh, type Host } from "./host-double";

const MiB = 1024 ** 2;
const anonymousName = "a".repeat(64);

const fill = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{\{(\w+)\}\}/gu, (_match, name: string) => String(values[name] ?? ""));

const hosts: Host[] = [];
afterEach(() => {
  cleanup();
  for (const host of hosts.splice(0)) host.deck.dispose();
});

async function openHost(): Promise<Host> {
  const host = createHost([
    container("web", {
      imageId: `sha256:${id("node")}`,
      mounts: [{ Type: "volume", Name: "shop_data", Source: "/v/shop", Destination: "/data", RW: true }]
    }),
    container("old", { status: "exited", exitCode: 0 })
  ]);
  hosts.push(host);
  host.docker.state.disk = {
    Images: [
      { ID: `sha256:${id("alpine")}`, Repository: "alpine", Tag: "3", CreatedAt: "2026-12-01T00:00:00Z", Size: "8MiB", SharedSize: "0B", UniqueSize: "8MiB", Containers: "0" },
      { ID: `sha256:${id("node")}`, Repository: "node", Tag: "22", CreatedAt: "2026-12-02T00:00:00Z", Size: "100MiB", SharedSize: "20MiB", UniqueSize: "80MiB", Containers: "1" },
      { ID: `sha256:${id("dangling")}`, Repository: "<none>", Tag: "<none>", CreatedAt: "2026-12-03T00:00:00Z", Size: "5MiB", SharedSize: "0B", UniqueSize: "5MiB", Containers: "0" }
    ],
    Containers: [
      { ID: id("web"), Size: "1MiB" },
      { ID: id("old"), Size: "2MiB" }
    ],
    Volumes: [
      { Name: "shop_data", Driver: "local", Mountpoint: "/v/shop", Labels: "com.docker.compose.project=shop", Links: "1", Size: "50MiB" },
      { Name: "spare_named", Driver: "local", Mountpoint: "/v/spare", Labels: "", Links: "0", Size: "30MiB" },
      { Name: anonymousName, Driver: "local", Mountpoint: "/v/anon", Labels: "com.docker.volume.anonymous=", Links: "0", Size: "4MiB" }
    ],
    BuildCache: [
      { ID: "cache1", CacheType: "regular", Description: "COPY package.json", Size: "40MiB", InUse: "false", Shared: "false", LastUsedAt: "2026-12-20T00:00:00Z" },
      { ID: "cache2", CacheType: "regular", Description: "RUN build", Size: "60MiB", InUse: "true", Shared: "false", LastUsedAt: "2026-12-21T00:00:00Z" },
      { ID: "cache3", CacheType: "regular", Description: "shared duplicate", Size: "40MiB", InUse: "false", Shared: "true", LastUsedAt: "2026-12-20T00:00:00Z" },
      { ID: "cache4", CacheType: "internal", Description: "internal helper", Size: "10MiB", InUse: "false", Shared: "false", LastUsedAt: "2026-12-20T00:00:00Z" }
    ]
  };
  host.docker.state.networks = [
    { Id: id("bridge"), Name: "bridge", Driver: "bridge", Scope: "local", Internal: false, IPAM: { Config: [{ Subnet: "172.17.0.0/16" }] }, Labels: {}, Containers: { [id("web")]: {} } },
    { Id: id("shop_default"), Name: "shop_default", Driver: "bridge", Scope: "local", Internal: false, IPAM: { Config: [{ Subnet: "172.18.0.0/16" }] }, Labels: {}, Containers: { [id("web")]: {} } },
    { Id: id("stale_net"), Name: "stale_net", Driver: "bridge", Scope: "local", Internal: false, IPAM: { Config: [{ Subnet: "172.19.0.0/16" }] }, Labels: {}, Containers: {} }
  ];
  await host.ready();
  return host;
}

function renderPage(host: Host, section?: string) {
  return render(
    <HostFrame>
      <ResourcesPage deck={host.deck} params={{ tab: "resources", ...(section ? { section } : {}) }} />
    </HostFrame>
  );
}

const text = (key: string, values: Record<string, string | number> = {}): string => fill(zh[key] ?? key, values);

describe("cleanup plan", () => {
  const disk: DiskUsage = {
    images: [
      { id: "sha256:1", repository: "alpine", tag: "3", createdAt: "2026-12-01T00:00:00Z", sizeBytes: 8 * MiB, sharedBytes: 0, uniqueBytes: 8 * MiB, containers: 0 },
      { id: "sha256:2", repository: "node", tag: "22", createdAt: "2026-12-02T00:00:00Z", sizeBytes: 100 * MiB, sharedBytes: 20 * MiB, uniqueBytes: 80 * MiB, containers: 1 },
      { id: "sha256:3", repository: null, tag: null, createdAt: "2026-12-03T00:00:00Z", sizeBytes: 5 * MiB, sharedBytes: 0, uniqueBytes: 5 * MiB, containers: 0 },
      { id: "sha256:4", repository: "postgres", tag: null, createdAt: "2026-12-04T00:00:00Z", sizeBytes: 30 * MiB, sharedBytes: 0, uniqueBytes: 30 * MiB, containers: 0 }
    ],
    volumes: [
      { name: "shop_data", driver: "local", mountpoint: "/v", anonymous: false, composeProject: "shop", sizeBytes: 50 * MiB, links: 1 },
      { name: "spare_named", driver: "local", mountpoint: "/v", anonymous: false, composeProject: null, sizeBytes: 30 * MiB, links: 0 },
      { name: anonymousName, driver: "local", mountpoint: "/v", anonymous: true, composeProject: null, sizeBytes: 4 * MiB, links: 0 }
    ],
    buildCache: [
      { id: "cache1", type: "regular", description: "COPY package.json", sizeBytes: 40 * MiB, inUse: false, shared: false, lastUsedAt: "2026-12-20T00:00:00Z" },
      { id: "cache2", type: "regular", description: "RUN build", sizeBytes: 60 * MiB, inUse: true, shared: false, lastUsedAt: "2026-12-21T00:00:00Z" },
      { id: "cache3", type: "regular", description: "shared duplicate", sizeBytes: 40 * MiB, inUse: false, shared: true, lastUsedAt: "2026-12-20T00:00:00Z" },
      { id: "cache4", type: "internal", description: "internal helper", sizeBytes: 10 * MiB, inUse: false, shared: false, lastUsedAt: "2026-12-20T00:00:00Z" },
      { id: "cache5", type: "frontend", description: "frontend image", sizeBytes: 10 * MiB, inUse: false, shared: false, lastUsedAt: "2026-12-20T00:00:00Z" }
    ],
    containerBytes: { old: 2 * MiB, web: 1 * MiB },
    totals: {
      images: { sizeBytes: 200 * MiB, reclaimableBytes: 33 * MiB },
      containers: { sizeBytes: 20 * MiB, reclaimableBytes: 7 * MiB },
      volumes: { sizeBytes: 500 * MiB, reclaimableBytes: 400 * MiB },
      buildCache: { sizeBytes: 120 * MiB, reclaimableBytes: 40 * MiB }
    }
  };
  const containers = [
    { id: "web", name: "web", state: "running" },
    { id: "old", name: "old", state: "exited" },
    { id: "made", name: "made", state: "created" }
  ] as unknown as ContainerSummary[];
  const networks = [
    { id: "n1", name: "bridge", builtin: true, containerIds: ["web"] },
    { id: "n2", name: "shop_default", builtin: false, containerIds: ["web"] },
    { id: "n3", name: "stale_net", builtin: false, containerIds: [] }
  ] as unknown as NetworkSummary[];

  it("matches what each prune command actually deletes and keeps named volumes out", () => {
    const plan = cleanupPlan(disk, containers, networks);
    expect(plan.map((suggestion) => suggestion.target)).toEqual([
      "build-cache", "dangling-images", "networks", "unused-images", "containers", "anonymous-volumes"
    ]);
    const byTarget = Object.fromEntries(plan.map((suggestion) => [suggestion.target, suggestion]));
    expect(byTarget["build-cache"]!.items).toEqual(["COPY package.json"]);
    expect(byTarget["build-cache"]!.reclaimableBytes).toBe(40 * MiB);
    expect(byTarget["build-cache"]!.bound).toBe("exact");
    expect(byTarget["dangling-images"]!.items).toEqual([shortImageId("sha256:3"), "postgres:<none>"]);
    expect(byTarget["dangling-images"]!.reclaimableBytes).toBe(35 * MiB);
    expect(byTarget["dangling-images"]!.bound).toBe("at-least");
    expect(byTarget.networks!.items).toEqual(["stale_net"]);
    expect(byTarget.networks!.reclaimableBytes).toBe(0);
    expect(byTarget["unused-images"]!.items).toEqual(["alpine:3", shortImageId("sha256:3"), "postgres:<none>"]);
    expect(byTarget["unused-images"]!.reclaimableBytes).toBe(33 * MiB);
    expect(byTarget.containers!.items).toEqual(["old", "made"]);
    expect(byTarget.containers!.reclaimableBytes).toBe(7 * MiB);
    expect(byTarget["anonymous-volumes"]!.items).toEqual([anonymousName]);
    expect(byTarget["anonymous-volumes"]!.reclaimableBytes).toBe(4 * MiB);
    const allItems = plan.flatMap((suggestion) => suggestion.items);
    expect(allItems).not.toContain("shop_data");
    expect(allItems).not.toContain("spare_named");
    // Named volumes are not in the plan, and totals.volumes.reclaimableBytes must not leak into the total.
    expect(totalReclaimable(disk, containers, networks)).toBe(84 * MiB);
  });

  it("builds the composition from docker system df totals, not from row sizes", () => {
    expect(storageBreakdown(disk)).toEqual({ images: 200 * MiB, volumes: 500 * MiB, containers: 20 * MiB, buildCache: 120 * MiB, total: 840 * MiB });
  });

  it("uses the id for any image without a tag, including repo:<none>", () => {
    expect(imageReference(disk.images[0]!)).toBe("alpine:3");
    expect(imageReference(disk.images[2]!)).toBe("sha256:3");
    expect(imageReference(disk.images[3]!)).toBe("sha256:4");
    expect(disk.images[3]!.tag).toBeNull();
  });

  it("reads freed space from prune output", () => {
    expect(parseReclaimedSpace("Deleted Images:\nuntagged: x\n\nTotal reclaimed space: 1.5MB\n")).toBe(1_500_000);
    expect(parseReclaimedSpace("ID\tRECLAIMABLE\nTotal: 512MB")).toBe(512_000_000);
    expect(parseReclaimedSpace("done")).toBeNull();
  });
});

describe("resources page", () => {
  it("loads disk usage on open and shows the composition estimate", async () => {
    const host = await openHost();
    renderPage(host);
    expect(screen.getByText(text("resources.loading.title"))).toBeTruthy();
    expect(await screen.findByText(text("resources.usage.used"))).toBeTruthy();
    expect(screen.getByText(text("resources.usage.reclaimableLabel"))).toBeTruthy();
    expect(screen.getByText(/≈/)).toBeTruthy();
    const calls = vi.mocked(host.docker.command.run).mock.calls.map(([, args]) => (args as string[]).join(" "));
    expect(calls.some((args) => args.startsWith("system df"))).toBe(true);
    expect(host.docker.changes).toEqual([]);
  });

  it("shows the totals from docker system df even when row sizes differ", async () => {
    const host = await openHost();
    host.docker.state.replies["system df --format json"] = [
      { Type: "Images", Size: "100GB", Reclaimable: "40GB (40%)" },
      { Type: "Containers", Size: "1GB", Reclaimable: "0B" },
      { Type: "Local Volumes", Size: "2GB", Reclaimable: "1GB" },
      { Type: "Build Cache", Size: "3GB", Reclaimable: "2GB" }
    ].map((row) => JSON.stringify(row)).join("\n");
    renderPage(host);
    expect(await screen.findByText(formatDiskBytes(106_000_000_000))).toBeTruthy();
    expect(screen.getByText(formatDiskBytes(100_000_000_000))).toBeTruthy();
  });

  it("asks before pruning and shows the command and affected items", async () => {
    const host = await openHost();
    const user = userEvent.setup();
    renderPage(host);
    const prune = await screen.findByRole("button", { name: text("resources.cleanup.actionFor", { name: text("resources.suggestion.build-cache.title") }) });
    await user.click(prune);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(text("resources.dialog.pruneTitle", { name: text("resources.suggestion.build-cache.title") }))).toBeTruthy();
    expect(within(dialog).getByText("docker builder prune --force")).toBeTruthy();
    expect(within(dialog).getByText(text("resources.dialog.itemsHeading", { count: 1 }))).toBeTruthy();
    expect(within(dialog).getByText("COPY package.json")).toBeTruthy();
    expect(within(dialog).queryByText("shared duplicate")).toBeNull();
    expect(within(dialog).queryByText("internal helper")).toBeNull();
    expect(host.docker.changes).toEqual([]);
    expect(host.docker.command.spawn).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: text("resources.dialog.confirmCleanup") }));
    await waitFor(() => expect(host.docker.changes).toContainEqual(["builder", "prune", "--force"]));
    await waitFor(() => expect(host.ui.notify).toHaveBeenCalledWith(expect.objectContaining({ message: text("resources.action.cleanedNoSize"), variant: "success" })));
  });

  it("uses the image id for an untagged repository and does not offer a pull", async () => {
    const host = await openHost();
    const untaggedId = `sha256:${id("postgres")}`;
    host.docker.state.disk.Images.push({
      ID: untaggedId, Repository: "postgres", Tag: "<none>", CreatedAt: "2026-12-04T00:00:00Z",
      Size: "30MiB", SharedSize: "0B", UniqueSize: "30MiB", Containers: "0"
    });
    const user = userEvent.setup();
    renderPage(host);
    expect(await screen.findByText("postgres（无标签）")).toBeTruthy();
    expect(screen.queryByRole("button", { name: text("resources.action.pullImage", { name: "postgres" }) })).toBeNull();
    await user.click(screen.getByRole("button", { name: text("resources.action.deleteImage", { name: "postgres（无标签）" }) }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(`docker image rm ${untaggedId}`)).toBeTruthy();
    expect(within(dialog).queryByText("docker image rm postgres")).toBeNull();
    expect(host.docker.changes).toEqual([]);
  });

  it("merges identical cache descriptions into one line with a count", async () => {
    const host = await openHost();
    host.docker.state.disk.BuildCache = [
      ...Array.from({ length: 4 }, (_value, index) => ({
        ID: `cache-same-${index}`, CacheType: "regular", Description: "same step", Size: "1MiB", InUse: "false", Shared: "false", LastUsedAt: "2026-12-20T00:00:00Z"
      })),
      { ID: "cache-other", CacheType: "regular", Description: "other step", Size: "2MiB", InUse: "false", Shared: "false", LastUsedAt: "2026-12-20T00:00:00Z" }
    ];
    const user = userEvent.setup();
    renderPage(host);
    await user.click(await screen.findByRole("button", { name: text("resources.cleanup.actionFor", { name: text("resources.suggestion.build-cache.title") }) }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(text("resources.dialog.itemsHeading", { count: 5 }))).toBeTruthy();
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(2);
    expect(within(dialog).getByText("same step")).toBeTruthy();
    expect(within(dialog).getByText("×4")).toBeTruthy();
  });

  it("folds a long deletion list and shows the total", async () => {
    const host = await openHost();
    host.docker.state.disk.BuildCache = Array.from({ length: 8 }, (_value, index) => ({
      ID: `cache-${index}`, Description: `Step ${index + 1}`, Size: "1MiB", InUse: "false", Shared: "false", LastUsedAt: "2026-12-20T00:00:00Z"
    }));
    const user = userEvent.setup();
    renderPage(host);
    await user.click(await screen.findByRole("button", { name: text("resources.cleanup.actionFor", { name: text("resources.suggestion.build-cache.title") }) }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(text("resources.dialog.itemsHeading", { count: 8 }))).toBeTruthy();
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(6);
    await user.click(within(dialog).getByRole("button", { name: text("resources.dialog.expand", { count: 8 }) }));
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(8);
    expect(within(dialog).getByRole("button", { name: text("resources.dialog.collapse") })).toBeTruthy();
  });

  it("reports the space freed from prune output", async () => {
    const host = await openHost();
    host.docker.state.replies["builder prune --force"] = "Total reclaimed space: 1.5MB";
    const user = userEvent.setup();
    renderPage(host);
    await user.click(await screen.findByRole("button", { name: text("resources.cleanup.actionFor", { name: text("resources.suggestion.build-cache.title") }) }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: text("resources.dialog.confirmCleanup") }));
    await waitFor(() => expect(host.ui.notify).toHaveBeenCalledWith(expect.objectContaining({
      message: text("resources.action.cleaned", { size: formatDiskBytes(1_500_000) }),
      variant: "success"
    })));
  });

  it("deletes an unused named volume only after the heavier confirmation", async () => {
    const host = await openHost();
    const user = userEvent.setup();
    renderPage(host, "volumes");
    const remove = await screen.findByRole("button", { name: text("resources.action.deleteVolume", { name: "spare_named" }) });
    await user.click(remove);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(text("resources.dialog.deleteNamedVolumeTitle", { name: "spare_named" }))).toBeTruthy();
    expect(within(dialog).getByText(text("resources.dialog.deleteNamedVolumeBody"))).toBeTruthy();
    expect(within(dialog).getByText("docker volume rm spare_named")).toBeTruthy();
    expect(host.docker.changes).toEqual([]);

    await user.click(within(dialog).getByRole("button", { name: text("resources.dialog.deleteNamedVolumeConfirm") }));
    await waitFor(() => expect(host.docker.changes).toContainEqual(["volume", "rm", "spare_named"]));
    await waitFor(() => expect(host.ui.notify).toHaveBeenCalledWith(expect.objectContaining({ message: text("resources.action.deletedVolume", { name: "spare_named" }) })));
  });

  it("disables deleting anything in use and says who uses it", async () => {
    const host = await openHost();
    renderPage(host);
    const imageDelete = await screen.findByRole("button", { name: /正在被.*web.*使用，无法删除/ }) as HTMLButtonElement;
    expect(imageDelete.disabled).toBe(true);
    expect((screen.getByRole("button", { name: text("resources.action.deleteImage", { name: "alpine:3" }) }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("lists volumes with owners, users and shortened anonymous names", async () => {
    const host = await openHost();
    const user = userEvent.setup();
    renderPage(host, "volumes");
    expect(await screen.findByText("shop_data")).toBeTruthy();
    expect(screen.getByText("shop")).toBeTruthy();
    expect(screen.getByText(text("resources.volume.anonymous"))).toBeTruthy();
    expect(screen.getByText("aaaaaaaaaaaa…")).toBeTruthy();
    expect(screen.getByText("web")).toBeTruthy();
    const inUse = screen.getByRole("button", { name: /正在被.*web.*使用，无法删除/ }) as HTMLButtonElement;
    expect(inUse.disabled).toBe(true);
    await user.click(inUse);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("protects built-in and occupied networks and allows removing an unused one", async () => {
    const host = await openHost();
    const user = userEvent.setup();
    renderPage(host, "networks");
    expect(await screen.findByText("stale_net")).toBeTruthy();
    expect(screen.getAllByText("bridge").length).toBeGreaterThan(0);
    expect((screen.getByRole("button", { name: text("resources.action.builtinCannotDelete") }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /正在被.*web.*使用，无法删除/ }) as HTMLButtonElement).disabled).toBe(true);
    const remove = screen.getByRole("button", { name: text("resources.action.deleteNetwork", { name: "stale_net" }) });
    await user.click(remove);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("docker network rm stale_net")).toBeTruthy();
    expect(host.docker.changes).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: text("resources.dialog.confirmDelete") }));
    await waitFor(() => expect(host.docker.changes).toContainEqual(["network", "rm", "stale_net"]));
  });

  it("searches, filters unused items and switches tabs through the address", async () => {
    const host = await openHost();
    const user = userEvent.setup();
    renderPage(host);
    expect(await screen.findByText("node:22")).toBeTruthy();
    const search = screen.getByRole("textbox", { name: text("resources.search.images") });
    await user.type(search, "alpine");
    expect(screen.queryByText("node:22")).toBeNull();
    expect(screen.getByText("alpine:3")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: text("resources.search.clear") }));
    await user.click(screen.getByRole("button", { name: text("resources.filter.unused") }));
    expect(screen.queryByText("node:22")).toBeNull();
    expect(screen.getByText("alpine:3")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /^卷/ }));
    expect(host.ui.openWorkspaceView).toHaveBeenCalledWith("docker", { params: { tab: "resources", section: "volumes" } });
  });

  it("pulls an image update and tells the agent what to do", async () => {
    const host = await openHost();
    const user = userEvent.setup();
    renderPage(host);
    await user.click(await screen.findByRole("button", { name: text("resources.action.pullImage", { name: "alpine:3" }) }));
    await waitFor(() => expect(host.docker.changes).toContainEqual(["pull", "alpine:3"]));
    await waitFor(() => expect(host.ui.notify).toHaveBeenCalledWith(expect.objectContaining({ message: text("resources.action.pulled", { name: "alpine:3" }) })));

    await user.click(screen.getByRole("button", { name: text("resources.cleanup.askAgent") }));
    expect(host.conversation.insertText).toHaveBeenCalledWith(text("resources.agentPrompt"));
  });

  it("reports a failed operation with the reason from Docker", async () => {
    const host = await openHost();
    host.docker.state.replies[`volume rm ${anonymousName}`] = { stdout: "", stderr: "volume is in use", exitCode: 1 };
    const user = userEvent.setup();
    renderPage(host, "volumes");
    await user.click(await screen.findByRole("button", { name: text("resources.action.deleteVolume", { name: anonymousName }) }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: text("resources.dialog.confirmDelete") }));
    await waitFor(() => expect(host.ui.notify).toHaveBeenCalledWith(expect.objectContaining({
      message: text("resources.action.failed"),
      error: expect.objectContaining({ message: expect.stringContaining("volume is in use") })
    })));
  });

  it("shows an error state when the usage report fails and retries", async () => {
    const host = await openHost();
    host.docker.state.replies["system df"] = { stdout: "", stderr: "engine busy", exitCode: 1 };
    const user = userEvent.setup();
    renderPage(host);
    expect(await screen.findByText(text("resources.error.title"))).toBeTruthy();
    delete host.docker.state.replies["system df"];
    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText(text("resources.usage.used"))).toBeTruthy();
  });
});
