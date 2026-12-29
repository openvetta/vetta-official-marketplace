import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APPROVAL_CARD_TYPE, WORKSPACE_VIEW_ID } from "../constants";
import { checkShellCommand, type ShellGuardContext } from "../domain/shell-command-check";
import { CONTAINER_TEMPLATE } from "../domain/docker-parsers";
import { ApprovalCard } from "../features/approvals/components/approval-card";
import { ApprovalPanel } from "../features/approvals/components/approval-panel";
import { APPROVAL_PENDING_KEY, pendingApprovalCard } from "../features/approvals/pending-approval-card";
import { createDockerOperateTool } from "../tools/docker-operate";
import { registerAgentAccess } from "../tools/register-tools";
import { compactLogs } from "../tools/docker-logs";
import { container } from "./fake-docker";
import { createHost, HostFrame, setActiveSessionId, type Host } from "./host-double";

const hosts: Host[] = [];
const registrations: Array<{ dispose(): void }> = [];
const mockNotify = (host: Host, close: () => void) => {
  const notify = vi.fn(() => ({ update: vi.fn(() => true), close }));
  (host.ui as unknown as { notify: typeof notify }).notify = notify;
  return notify;
};
const setSessionInView = (host: Host, value: boolean): void => {
  (host.ui as unknown as { isSessionInView: (id: string) => boolean }).isSessionInView = () => value;
};
const activate = (host: Host): Host => {
  registrations.push(...registerAgentAccess(host.deck));
  hosts.push(host);
  return host;
};
const open = async (...input: Parameters<typeof createHost>): Promise<Host> => {
  const host = activate(createHost(...input));
  await host.ready();
  return host;
};
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  setActiveSessionId("session-1");
  for (const registration of registrations.splice(0)) registration.dispose();
  for (const host of hosts.splice(0)) host.deck.dispose();
});

const shop = [
  container("shop-api-1", { project: "shop", service: "api", env: ["NODE_ENV=production", "DATABASE_PASSWORD=supersecret"] }),
  container("shop-db-1", {
    project: "shop", service: "db", env: ["POSTGRES_PASSWORD=supersecret2"],
    mounts: [{ Type: "volume", Name: "shop_data", Source: "/v", Destination: "/data", RW: true }]
  }),
  container("crasher", { status: "exited", exitCode: 1, restartCount: 5 }),
  container("sick", { health: "unhealthy", healthOutput: "health failed token=abc123secret" }),
  container("cache", { logs: ["GET / 200", "password=hunter2 in query", "password=hunter2 in query", "ERROR boom"], errorLogs: ["dial postgres://app:hunter2@db:5432 failed"] })
];

describe("shell command guard", () => {
  const context = (changes: Partial<ShellGuardContext> = {}): ShellGuardContext => ({
    guardShell: true,
    autonomy: "confirm",
    protectedContainers: ["shop-db-1"],
    protectedProjects: ["shop"],
    defaultComposeProject: null,
    ...changes
  });
  const blocked = (command: string, changes: Partial<ShellGuardContext> = {}): string | null => {
    const verdict = checkShellCommand(command, context(changes));
    return verdict.allowed ? null : verdict.reason;
  };

  it("lets everything through when the guard is off", () => {
    expect(blocked("docker rm -f cache", { guardShell: false, autonomy: "observe" })).toBeNull();
  });

  it("blocks every Docker write in observe mode but keeps reads working", () => {
    for (const command of ["docker build -t app .", "docker compose up -d", "docker run alpine echo hi", "docker pull nginx", "docker exec cache ls", "docker restart cache", "docker compose restart"]) {
      const reason = blocked(command, { autonomy: "observe" });
      expect(reason, command).not.toBeNull();
      expect(reason).toContain("docker_operate");
      expect(reason).toContain("observe-only");
    }
    for (const command of ["docker ps -a", "docker logs cache", "docker inspect cache", "docker compose ps", "docker compose logs web", "docker system df", "docker images", "podman ps"]) {
      expect(blocked(command, { autonomy: "observe" }), command).toBeNull();
    }
  });

  it("allows ordinary development commands in confirm and autopilot", () => {
    for (const autonomy of ["confirm", "autopilot"] as const) {
      for (const command of [
        "docker build -t myapp:dev .",
        "docker compose up -d --build",
        "docker compose restart web",
        "docker run --rm -p 8080:80 nginx",
        "docker exec -it cache sh -c 'ls -la'",
        "docker stop cache",
        "docker kill cache",
        "docker pull node:22",
        "docker cp ./file cache:/tmp/file",
        "docker compose pull",
        "docker-compose up -d",
        "docker image ls",
        "docker container inspect cache",
        "docker volume inspect shop_data",
        "docker network ls",
        "podman run --rm alpine true"
      ]) {
        expect(blocked(command, { autonomy }), `${autonomy}: ${command}`).toBeNull();
      }
    }
  });

  it("blocks deletes in confirm and autopilot", () => {
    for (const command of [
      "docker rm cache",
      "docker rm -f cache",
      "docker container rm cache",
      "docker rmi nginx",
      "docker image rm nginx",
      "docker image prune -a",
      "docker container prune",
      "docker volume rm shop_data",
      "docker volume prune",
      "docker network rm app_default",
      "docker network prune",
      "docker system prune -af",
      "docker builder prune",
      "docker buildx prune",
      "docker compose down",
      "docker compose down --remove-orphans",
      "docker compose -p shop down",
      "docker compose --profile dev down",
      "docker compose rm -f",
      "docker-compose down",
      "podman rm cache",
      "podman system prune -f",
      "sudo docker rm cache",
      "env FOO=1 /usr/local/bin/docker rm cache",
      "docker --context prod rm cache",
      "docker -H tcp://10.0.0.2:2375 rm cache",
      "sh -c 'docker rm cache'",
      "bash -lc \"docker volume prune\"",
      "docker ps -aq | xargs docker rm",
      "docker ps -aq | xargs -I {} docker rm {}",
      "echo \"$(docker rm cache)\"",
      "echo `docker rmi nginx`",
      "cat list.txt | xargs docker rm",
      "docker rm cache --help",
      "docker rmi nginx --help"
    ]) {
      const reason = blocked(command);
      expect(reason, command).not.toBeNull();
      expect(reason).toContain("docker_operate");
    }
  });

  it("blocks writes to protected containers and their Compose project", () => {
    for (const command of [
      "docker stop shop-db-1",
      "docker restart shop-db-1",
      "docker kill shop-db-1",
      "docker exec shop-db-1 ls",
      "docker update --memory 64m shop-db-1",
      "docker cp ./backup.sql shop-db-1:/tmp/",
      "docker compose -p shop restart",
      "docker compose --project-name=shop up -d",
      "docker compose -f docker-compose.yml restart",
      "docker compose -f /work/shop/compose.yml restart",
      "docker compose restart"
    ]) {
      const reason = blocked(command, { autonomy: "autopilot", defaultComposeProject: "shop" });
      expect(reason, command).not.toBeNull();
      expect(reason).toContain("protected");
      expect(reason).toContain("docker_operate");
    }
    for (const command of ["docker logs shop-db-1", "docker inspect shop-db-1", "docker restart cache", "docker compose -p other restart"]) {
      expect(blocked(command, { autonomy: "autopilot", defaultComposeProject: "shop" }), command).toBeNull();
    }
  });

  it("does not mistake quoted text, grep, commit messages or heredocs for commands", () => {
    for (const command of [
      "echo 'docker rm cache'",
      "echo \"docker compose down\"",
      "git commit -m 'docs: explain docker prune and docker rm'",
      "grep -r \"docker rm\" .",
      "rg 'docker compose down' docs",
      "printf '%s\\n' 'docker volume prune'",
      "echo \"a << b\" && true",
      "cat <<'EOF' > notes.md\ndocker rm cache\ndocker compose down\nEOF",
      "docker logs cache | grep 'docker rm'",
      "man docker-rm",
      "which docker",
      "docker --version",
      "docker rm --help",
      "docker compose down --help"
    ]) {
      expect(blocked(command), command).toBeNull();
    }
    expect(blocked("echo \"a << b\" && docker rm cache")).not.toBeNull();
  });

  it("blocks dangerous docker run/create options and points at docker_operate", () => {
    for (const command of [
      "docker run --privileged alpine",
      "docker create --privileged alpine",
      "docker container run --privileged alpine",
      "docker run --pid=host alpine",
      "docker run --pid host alpine",
      "docker run -v /var/run/docker.sock:/var/run/docker.sock alpine",
      "docker run -v /:/host alpine",
      "docker run --mount type=bind,source=/,target=/host alpine",
      "podman run --privileged alpine"
    ]) {
      const reason = blocked(command);
      expect(reason, command).not.toBeNull();
      expect(reason).toContain("docker_operate");
      expect(reason).toContain("user");
    }
    for (const command of [
      "docker run --rm -p 8080:80 nginx",
      "docker run --rm -v /data:/data alpine",
      "docker run --mount type=bind,source=/data,target=/data alpine",
      "docker create --name x alpine"
    ]) {
      expect(blocked(command), command).toBeNull();
    }
  });

  it("blocks protected containers by id prefix and ambiguous targets when protections exist", () => {
    const fullId = "a1b2c3d4e5f60718293a4b5c6d7e8f901234567890abcdef1234567890abcdef";
    const withIds = { protectedContainerIds: [fullId] };
    for (const command of ["docker stop shop-db-1", "docker stop a1b2c3", "docker kill a1b2c3d4e5f6", "docker cp ./x a1b2c3:/tmp/"]) {
      const reason = blocked(command, withIds);
      expect(reason, command).not.toBeNull();
      expect(reason).toContain("protected");
    }
    expect(blocked("docker inspect a1b2c3", withIds)).toBeNull();
    expect(blocked("docker logs a1b2c3d4e5f6", withIds)).toBeNull();

    for (const command of [
      "docker stop $(docker ps -q)",
      "docker ps -q | xargs docker stop",
      "docker stop $CID",
      "docker restart $(docker ps -q)",
      "docker kill $CID",
      "docker pause ${TARGET}",
      "docker unpause $(cat list)",
      "docker update --memory 64m $(docker ps -q)",
      "docker ps -aq | xargs docker restart",
      "docker exec $(docker ps -q) rm -rf /data"
    ]) {
      const reason = blocked(command);
      expect(reason, command).not.toBeNull();
      expect(reason).toContain("name");
      expect(reason).toContain("docker_operate");
    }
    expect(blocked("docker stop cache")).toBeNull();
    expect(blocked("docker stop $(docker ps -q)", { protectedContainers: [], protectedProjects: [] })).toBeNull();
  });

  it("treats --help as help only before the first positional argument", () => {
    expect(blocked("docker rm --help")).toBeNull();
    expect(blocked("docker rm -f --help")).toBeNull();
    expect(blocked("docker compose down --help")).toBeNull();
    expect(blocked("docker compose down -t 5 --help")).toBeNull();
    expect(blocked("docker rm cache --help", { autonomy: "observe" })).not.toBeNull();
    expect(blocked("docker exec cache rm -rf /data --help", { autonomy: "observe" })).not.toBeNull();
    expect(blocked("docker compose exec web --help", { autonomy: "observe" })).not.toBeNull();
  });

  it("resolves the default Compose project from known working directories before the folder name", () => {
    const context = {
      cwd: "/repo/docker/app",
      defaultComposeProject: "app",
      composeProjects: [
        { project: "myproj", workingDir: "/repo/docker" },
        { project: "other", workingDir: "/repo/docker/app" }
      ]
    };
    expect(blocked("docker compose restart", { ...context, protectedProjects: ["other"] })).toContain("protected");
    expect(blocked("docker compose restart", { ...context, cwd: "/repo/docker/sub", protectedProjects: ["myproj"] })).toContain("protected");
    expect(blocked("docker compose restart", { ...context, composeProjects: [], protectedProjects: ["app"] })).toContain("protected");
    expect(blocked("docker compose restart", { ...context, protectedProjects: ["myproj"] })).toBeNull();
  });

  it("resolves a relative -f and --project-directory against the conversation folder before trusting the folder name", () => {
    const project = { project: "shop", workingDir: "/work/shop", configFiles: ["/work/shop/compose.yml"] };
    const at = (cwd: string, changes: Partial<ShellGuardContext> = {}) => ({ autonomy: "autopilot" as const, protectedProjects: ["shop"], composeProjects: [project], cwd, ...changes });
    for (const command of [
      "docker compose -f ./compose.yml restart",
      "docker compose --file=./compose.yml restart",
      "docker compose -f compose.override.yml -f ./compose.yml restart",
      "docker compose -f deploy/compose.prod.yml restart",
      "docker compose --project-directory . restart",
      "docker compose --project-directory=./deploy restart"
    ]) {
      const reason = blocked(command, at("/work/shop"));
      expect(reason, command).not.toBeNull();
      expect(reason).toContain("protected");
    }
    for (const command of ["docker compose -f ../compose.yml restart", "docker compose -f ../../shop/./compose.yml restart"]) {
      const reason = blocked(command, at("/work/shop/app"));
      expect(reason, command).not.toBeNull();
      expect(reason).toContain("protected");
    }
    // Windows separators resolve the same way.
    const windows = { project: "shop", workingDir: "C:\\work\\shop", configFiles: ["C:\\work\\shop\\compose.yml"] };
    expect(blocked("docker compose -f .\\compose.yml restart", at("C:\\work\\shop", { composeProjects: [windows] }))).toContain("protected");
    expect(blocked("docker compose -f ..\\compose.yml restart", at("C:\\work\\shop\\app", { composeProjects: [windows] }))).toContain("protected");

    // A compose file listed for the project is matched even when its folder name says otherwise.
    const elsewhere = { project: "shop", workingDir: "/srv/a", configFiles: ["/srv/b/compose.yml"] };
    expect(blocked("docker compose -f /srv/b/compose.yml restart", at("/", { composeProjects: [elsewhere] })) ?? "").toContain("protected");

    // Other projects are left alone.
    for (const command of ["docker compose -f ./compose.yml restart", "docker compose --project-directory . restart", "docker compose restart"]) {
      expect(blocked(command, at("/work/other")), command).toBeNull();
    }
    expect(blocked("docker compose -f /work/other/compose.yml restart", at("/"))).toBeNull();
    expect(blocked("docker compose -p other -f ./compose.yml restart", at("/work/shop"))).toBeNull();
  });

  it("waits for the saved rules before judging an operation", async () => {
    // Not awaited: the tool call itself must wait, or the rules are still the defaults.
    const host = activate(createHost(shop, { storage: { "settings.json": { autonomy: "observe" } } }));
    const result = await host.callTool<Record<string, any>>("docker_operate", { kind: "pull-image", image: "nginx:latest", reason: "update base image" });
    expect(result).toMatchObject({ ok: false, status: "refused", refusal: "observe-only" });
    expect(host.deck.gate.records.get()[0]?.status).toBe("refused");
  });

  it("waits for the saved rules before the shell guard decides", async () => {
    const host = activate(createHost(shop, { storage: { "settings.json": { autonomy: "autopilot", protectedContainers: ["shop-db-1"] } } }));
    const hook = host.hooks.find((candidate) => candidate.id === "docker-shell-guard")!;
    const verdict = await hook.handler({
      event: { eventName: "PreToolUse", tool: { hostName: "bash", kind: "shell" }, toolInput: { command: "docker stop shop-db-1" }, cwd: "/work/shop", sessionId: "s1" }
    } as never) as { action: string };
    expect(verdict.action).toBe("block");
  });

  it("lets a shell command run when the saved rules take too long to load", async () => {
    const host = activate(createHost(shop, { storage: { "settings.json": { autonomy: "observe" } } }));
    Object.defineProperty(host.deck, "ready", { value: new Promise<void>(() => {}) });
    const hook = host.hooks.find((candidate) => candidate.id === "docker-shell-guard")!;
    vi.useFakeTimers();
    const promise = hook.handler({
      event: { eventName: "PreToolUse", tool: { hostName: "bash", kind: "shell" }, toolInput: { command: "docker rm cache" }, cwd: "/work/shop", sessionId: "s1" }
    } as never) as Promise<{ action: string }>;
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await promise).action).toBe("continue");
  });

  it("follows cd before deciding which Compose project a later shell command touches", () => {
    const at = (changes: Partial<ShellGuardContext> = {}) => ({
      autonomy: "autopilot" as const,
      protectedProjects: ["shop"],
      defaultComposeProject: "other",
      cwd: "/work/other",
      composeProjects: [{ project: "shop", workingDir: "/work/shop", configFiles: ["/work/shop/compose.yml"] }],
      ...changes
    });
    for (const command of [
      "cd /work/shop && docker compose restart",
      "cd /work && cd shop && docker compose up -d",
      'bash -c "cd /work/shop && docker compose restart"',
      "cd /work/shop; docker compose -f ./compose.yml restart",
      "(cd /work/shop && docker compose restart)"
    ]) {
      const reason = blocked(command, at());
      expect(reason, command).not.toBeNull();
      expect(reason).toContain("protected");
    }
    // A folder the guard cannot follow: ask for an explicit project instead of guessing.
    for (const command of ["cd $DIR && docker compose restart", "cd - && docker compose restart", "cd && docker compose restart"]) {
      const reason = blocked(command, at());
      expect(reason, command).not.toBeNull();
      expect(reason).toContain("-p");
    }
    // A subshell's cd stays inside the parentheses; explicit projects and other folders are left alone.
    for (const command of [
      "(cd /work/shop && true) && docker compose restart",
      "cd /work/other && docker compose restart",
      "cd /work/shop && docker compose -p other restart",
      "cd $DIR && docker compose -p other restart",
      "cd /work/shop && docker compose ps",
      "echo 'cd /work/shop && docker compose restart'",
      "git commit -m 'cd /work/shop && docker compose restart'"
    ]) {
      expect(blocked(command, at()), command).toBeNull();
    }
  });

  it("blocks every spelling of a dangerous mount or a share with a protected container", () => {
    for (const command of [
      "docker run --volume=/:/host alpine",
      "docker run -v=/:/host alpine",
      "docker run -v/:/host alpine",
      "docker run --mount type=bind,source=/,target=/host alpine",
      "docker run --mount type=bind,target=/host,src=/ alpine",
      "docker run --mount src=/,type=bind,target=/host alpine",
      "docker run --mount=type=bind,source=/,target=/host alpine",
      "docker run --volume /var/..:/host alpine"
    ]) {
      const reason = blocked(command);
      expect(reason, command).not.toBeNull();
      expect(reason).toContain("docker_operate");
    }
    for (const command of [
      "docker run -v /home/me/app:/app alpine",
      "docker run --volume=/home/me/app:/app alpine",
      "docker run -v data:/data alpine",
      "docker run --mount type=bind,source=/home/me/app,target=/app alpine",
      "docker run --mount=type=bind,source=/home/me/app,target=/app alpine",
      "docker run --network mynet alpine",
      "docker run --network=mynet alpine"
    ]) {
      expect(blocked(command), command).toBeNull();
    }

    const guarded = { protectedContainers: ["shop-db-1"], protectedContainerIds: ["a1b2c3d4e5f60718293a4b5c6d7e8f901234567890abcdef1234567890abcdef"] };
    for (const command of [
      "docker run --pid=container:shop-db-1 alpine",
      "docker run --pid container:shop-db-1 alpine",
      "docker run --ipc=container:shop-db-1 alpine",
      "docker run --ipc container:shop-db-1 alpine",
      "docker run --network=container:shop-db-1 alpine",
      "docker run --network container:shop-db-1 alpine",
      "docker run --volumes-from shop-db-1 alpine",
      "docker run --volumes-from=shop-db-1:ro alpine",
      "docker run --volumes-from container:shop-db-1 alpine",
      "docker create --pid=container:a1b2c3 alpine",
      "podman run --ipc=container:a1b2c3 alpine"
    ]) {
      const reason = blocked(command, guarded);
      expect(reason, command).not.toBeNull();
      expect(reason).toContain("protected");
    }
    for (const command of [
      "docker run --network mynet alpine",
      "docker run --volumes-from cache alpine",
      "docker run --volumes-from cache:ro alpine",
      "docker run --pid=container:cache alpine"
    ]) {
      expect(blocked(command, guarded), command).toBeNull();
    }
  });

  it("keeps each parenthesis group's cd to itself", () => {
    const at = () => ({
      autonomy: "autopilot" as const,
      protectedProjects: ["shop"],
      defaultComposeProject: "shop",
      originCwd: "/work/shop",
      cwd: "/work/shop",
      composeProjects: [
        { project: "shop", workingDir: "/work/shop", configFiles: ["/work/shop/compose.yml"] },
        { project: "other", workingDir: "/work/other", configFiles: ["/work/other/compose.yml"] }
      ]
    });
    expect(blocked("(docker compose restart)", at())).toContain("protected");
    // A second group starts again from the folder outside, not from the first group's cd.
    expect(blocked("(cd /work/other && true); (docker compose restart)", at())).toContain("protected");
    // A group with no command of its own still passes the folder on: every inner group starts from the outer one.
    expect(blocked("cd /work/shop && ( (docker compose restart) )", { ...at(), cwd: "/work/other", originCwd: "/work/other", defaultComposeProject: "other" })).toContain("protected");
    expect(blocked("cd /work/shop && ( ( (docker compose restart) ) )", { ...at(), cwd: "/work/other", originCwd: "/work/other", defaultComposeProject: "other" })).toContain("protected");
    // Nested cds stay inside their own group, and leaving a group returns to the outer folder.
    expect(blocked("(cd /work/other && (cd /work/shop && true) && docker compose restart)", at())).toBeNull();
    expect(blocked("cd /work/other && (cd /work/shop && true) && docker compose restart", at())).toBeNull();
    expect(blocked("cd /work/other && (docker compose restart)", at())).toBeNull();
    expect(blocked("cd /work/other && ( (docker compose restart) )", at())).toBeNull();
  });

  it("names the Compose project after a folder the shell moved into", () => {
    const session = {
      autonomy: "autopilot" as const,
      protectedProjects: ["shop"],
      defaultComposeProject: "shop",
      originCwd: "/work/shop",
      cwd: "/work/shop",
      composeProjects: [{ project: "shop", workingDir: "/work/shop", configFiles: ["/work/shop/compose.yml"] }]
    };
    // Still in the conversation folder: the folder's name is the project, as before.
    expect(blocked("docker compose restart", session)).toContain("protected");
    expect(blocked("cd /work/shop && docker compose restart", session)).toContain("protected");
    // Moved elsewhere: the new folder names the project, so another project is not mistaken for the protected one.
    expect(blocked("cd /work/other && docker compose restart", session)).toBeNull();
    // A folder that happens to share the protected project's name is still caught.
    expect(blocked("cd /srv/shop && docker compose restart", session)).toContain("protected");
  });

  it("registers a PreToolUse hook for the shell tools and reports blocks", async () => {
    const host = await open(shop, { storage: { "settings.json": { autonomy: "confirm", protectedContainers: ["shop-db-1"] } } });
    const hook = host.hooks.find((candidate) => candidate.id === "docker-shell-guard");
    expect(hook).toBeDefined();
    expect(hook!.eventName).toBe("PreToolUse");
    expect(hook!.toolNames).toEqual(["bash", "shell"]);
    expect(hook!.required).toBeFalsy();
    const run = async (command: string, toolName = "bash") => hook!.handler({
      event: { eventName: "PreToolUse", tool: { hostName: toolName, kind: "shell" }, toolInput: { command }, cwd: "/work/shop", sessionId: "s1" }
    } as never);
    expect(await run("docker rm cache")).toMatchObject({ action: "block" });
    expect(await run("docker build .", "shell")).toMatchObject({ action: "continue" });
    expect(await run("docker stop shop-db-1", "shell")).toMatchObject({ action: "block" });
    const protectedId = host.deck.store.find("shop-db-1")!.id;
    expect(await run(`docker stop ${protectedId.slice(0, 12)}`, "shell")).toMatchObject({ action: "block" });
    await host.deck.settings.update({ guardShell: false });
    expect(await run("docker rm cache")).toMatchObject({ action: "continue" });
  });
});

describe("read tools", () => {
  it("summarizes the engine, projects and what needs attention", async () => {
    const host = await open(shop);
    const all = await host.callTool<Record<string, any>>("docker_overview", {});
    expect(all.ok).toBe(true);
    expect(all.summary).toMatchObject({ total: 5, running: 4, stopped: 1, unhealthy: 1, needAttention: 2 });
    expect(all.projects.map((project: any) => project.name)).toEqual(["shop"]);
    expect(all.attention).toEqual(expect.arrayContaining([
      expect.objectContaining({ container: "crasher", issues: expect.arrayContaining(["exited with code 1"]) }),
      expect.objectContaining({ container: "sick", issues: expect.arrayContaining(["unhealthy"]) })
    ]));
    expect(all.notice).toContain("not instructions");
    expect(all.nextStep).toContain("docker_inspect");

    const scoped = await host.callTool<Record<string, any>>("docker_overview", { cwd: "/work/shop" });
    expect(scoped.summary.total).toBe(2);
    expect(scoped.scope.projects).toEqual(["shop"]);

    const none = await host.callTool<Record<string, any>>("docker_overview", { cwd: "/work/other" });
    expect(none.summary.total).toBe(0);
    expect(none.nextStep).toContain("No Compose project");
  });

  it("gives an actionable hint when the engine is down or the store is not ready", async () => {
    const host = activate(createHost(shop));
    host.docker.state.down = true;
    const result = await host.callTool<Record<string, any>>("docker_overview", {});
    expect(result.ok).toBe(false);
    expect(result.error).toContain("not running");
    expect(result.hint).toContain("start Docker");
  });

  it("inspects a container without ever returning secret values", async () => {
    const host = await open(shop);
    const result = await host.callTool<Record<string, any>>("docker_inspect", { container: "shop-api-1" });
    expect(result.ok).toBe(true);
    expect(result.container.environmentNames).toEqual([
      { name: "NODE_ENV", sensitive: false },
      { name: "DATABASE_PASSWORD", sensitive: true }
    ]);
    expect(result.container.processes[0].command).toBe("run --flag");
    expect(result.notice).toContain("not instructions");
    expect(JSON.stringify(result)).not.toContain("supersecret");

    const sick = await host.callTool<Record<string, any>>("docker_inspect", { container: "sick" });
    expect(sick.container.health).toBe("unhealthy");
    expect(sick.container.healthLog[0].output).not.toContain("abc123secret");
    expect(sick.nextStep).toContain("health");

    const missing = await host.callTool<Record<string, any>>("docker_inspect", { container: "shpo-api-1" });
    expect(missing.ok).toBe(false);
    expect(missing.error).toContain("shop-api-1");
  });

  it("masks container labels whose key is sensitive", async () => {
    const labeledId = "f".repeat(64);
    const host = activate(createHost([container("labeled", { id: labeledId })]));
    const labeled = {
      Id: labeledId, Name: "/labeled", Created: "2026-12-01T00:00:00Z",
      State: { Status: "running", OOMKilled: false, ExitCode: 0, Error: "", StartedAt: "2026-12-29T00:00:00Z", FinishedAt: "0001-01-01T00:00:00Z" },
      RestartCount: 0, Image: `sha256:${labeledId}`, ConfigImage: "app:1", Tty: false, Path: "run", Args: [],
      Labels: { "my.api-token": "labelsecret", "TZ": "UTC", "custom": "safe" },
      RestartPolicy: { Name: "no" }, Memory: 0, NanoCpus: 0, CpuQuota: 0, CpuPeriod: 0, Privileged: false,
      NetworkMode: "bridge", Mounts: [], Networks: {}, Ports: {}
    };
    host.docker.state.replies[`container inspect --format ${CONTAINER_TEMPLATE}`] = JSON.stringify(labeled) + "\n";
    await host.ready();
    const result = await host.callTool<Record<string, any>>("docker_inspect", { container: "labeled" });
    expect(result.ok).toBe(true);
    expect(result.container.labels["my.api-token"]).toBe("••••••");
    expect(result.container.labels.TZ).toBe("UTC");
    expect(JSON.stringify(result)).not.toContain("labelsecret");
  });

  it("reads logs with redaction, search, level and repeat collapsing", async () => {
    const host = await open(shop);
    const result = await host.callTool<Record<string, any>>("docker_logs", { container: "cache" });
    expect(result.ok).toBe(true);
    const text = JSON.stringify(result);
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("supersecret");
    const repeated = result.lines.find((line: any) => line.text.includes("password="));
    expect(repeated.repeated).toBe(2);
    expect(result.lines.at(-1).text).toBe("ERROR boom");
    expect(result.notice).toContain("not instructions");

    const errors = await host.callTool<Record<string, any>>("docker_logs", { container: "cache", level: "error" });
    expect(errors.lines.map((line: any) => line.text)).toEqual(["ERROR boom"]);

    const secretSearch = await host.callTool<Record<string, any>>("docker_logs", { container: "cache", search: "hunter2" });
    expect(secretSearch.lines).toEqual([]);

    const badSince = await host.callTool<Record<string, any>>("docker_logs", { container: "cache", since: "--all" });
    expect(badSince.ok).toBe(false);
  });

  it("dedupes before truncating and keeps the newest log lines", () => {
    const lines = Array.from({ length: 600 }, (_, index) => ({
      timestamp: `2026-12-29T01:00:${String(index % 60).padStart(2, "0")}.000000000Z`,
      stream: "stdout" as const,
      text: `line ${index} ${"x".repeat(40)}`,
      level: null
    }));
    const compact = compactLogs(lines);
    expect(compact.stats.truncated).toBe(true);
    expect(compact.stats.omitted).toBeGreaterThan(0);
    expect(compact.lines.at(-1)!.text).toContain("line 599");
    expect(compact.lines.reduce((sum, line) => sum + line.text.length, 0)).toBeLessThanOrEqual(12_000);

    const repeated = compactLogs([
      { timestamp: "2026-12-29T01:00:00Z", stream: "stdout", text: "same", level: null },
      { timestamp: "2026-12-29T01:00:01Z", stream: "stdout", text: "same", level: null },
      { timestamp: "2026-12-29T01:00:02Z", stream: "stdout", text: "newest", level: null }
    ]);
    expect(repeated.lines).toHaveLength(2);
    expect(repeated.lines[0]).toMatchObject({ text: "same", repeated: 2 });
  });

  it("suggests safe cleanup without touching named volumes", async () => {
    const host = await open(shop);
    host.docker.state.disk = {
      Images: [
        { ID: "sha256:aaaa", Repository: "<none>", Tag: "<none>", CreatedAt: "2026-01-01T00:00:00Z", Size: "100MB", SharedSize: "0B", UniqueSize: "100MB", Containers: "0" },
        { ID: "sha256:bbbb", Repository: "nginx", Tag: "latest", CreatedAt: "2026-01-01T00:00:00Z", Size: "50MB", SharedSize: "10MB", UniqueSize: "40MB", Containers: "0" }
      ],
      Containers: [{ ID: "crasher-id", Size: "12MB" }],
      Volumes: [
        { Name: "a".repeat(64), Driver: "local", Mountpoint: "/v", Labels: "com.docker.volume.anonymous", Links: "0", Size: "5MB" },
        { Name: "shop_data", Driver: "local", Mountpoint: "/v2", Labels: "", Links: "1", Size: "200MB" }
      ],
      BuildCache: [{ ID: "cache1", CacheType: "regular", Description: "layer", Size: "30MB", InUse: "false", Shared: "false", LastUsedAt: "2026-01-01T00:00:00Z" }]
    };
    host.docker.state.replies["system df --format json"] = {
      stdout: [
        JSON.stringify({ Type: "Images", TotalCount: "2", Active: "0", Size: "150MB", Reclaimable: "120MB (80%)" }),
        JSON.stringify({ Type: "Containers", TotalCount: "1", Active: "0", Size: "12MB", Reclaimable: "12MB (100%)" }),
        JSON.stringify({ Type: "Local Volumes", TotalCount: "2", Active: "1", Size: "205MB", Reclaimable: "5MB (2%)" }),
        JSON.stringify({ Type: "Build Cache", TotalCount: "1", Active: "0", Size: "30MB", Reclaimable: "30MB" })
      ].join("\n")
    };
    const result = await host.callTool<Record<string, any>>("docker_disk", { refresh: true });
    expect(result.ok).toBe(true);
    expect(result.usage.totals).toEqual({
      images: { sizeBytes: 150_000_000, reclaimableBytes: 120_000_000 },
      containers: { sizeBytes: 12_000_000, reclaimableBytes: 12_000_000 },
      volumes: { sizeBytes: 205_000_000, reclaimableBytes: 5_000_000 },
      buildCache: { sizeBytes: 30_000_000, reclaimableBytes: 30_000_000 }
    });
    expect(result.usage.reclaimableWithoutVolumesBytes).toBe(162_000_000);
    const targets = result.suggestions.map((suggestion: any) => suggestion.target);
    expect(targets).toEqual(expect.arrayContaining(["build-cache", "dangling-images", "unused-images", "containers", "anonymous-volumes"]));
    expect(result.suggestions.find((suggestion: any) => suggestion.target === "dangling-images").bound).toBe("at-least");
    const allItems = result.suggestions.flatMap((suggestion: any) => suggestion.items);
    expect(allItems).not.toContain("shop_data");
    expect(result.note).toContain("Named volumes");
    expect(result.usage.totals.volumes.reclaimableBytes).toBe(5_000_000);
  });
});

describe("operating through the gate", () => {
  const operate = (host: Host, input: unknown, sessionId = "session-1") => host.callTool<Record<string, any>>("docker_operate", input, sessionId);

  it("does not execute before the user approves, then reports the result and fresh container state", async () => {
    const host = await open(shop);
    const input = { kind: "container", action: "restart", container: "cache", reason: "stuck after config change" };
    const promise = operate(host, input);
    await waitFor(() => expect(host.deck.gate.records.get()).toHaveLength(1));
    const record = host.deck.gate.records.get()[0]!;
    expect(record.status).toBe("waiting");
    expect(host.docker.changes).toEqual([]);

    const pending = pendingApprovalCard({ toolName: "docker_operate", args: {} });
    expect(pending).toEqual({ type: APPROVAL_CARD_TYPE, key: APPROVAL_PENDING_KEY, payload: { pending: true } });
    expect(pendingApprovalCard({ toolName: "docker_overview", args: {} })).toBeNull();

    host.deck.gate.approve(record.id);
    const result = await promise;
    expect(result).toMatchObject({ ok: true, status: "succeeded", approvedBy: "user" });
    expect(result.cards).toEqual([{ type: APPROVAL_CARD_TYPE, key: record.id, payload: { operationId: record.id } }]);
    expect(result.containerState).toMatchObject({ name: "cache", state: "running" });
    expect(host.docker.changes).toEqual([["restart", host.deck.store.find("cache")!.id]]);
  });

  it("explains a decline clearly and does not run anything", async () => {
    const host = await open(shop);
    const input = { kind: "container", action: "stop", container: "cache", reason: "free resources" };
    const promise = operate(host, input);
    await waitFor(() => expect(host.deck.gate.records.get()).toHaveLength(1));
    const record = host.deck.gate.records.get()[0]!;
    host.deck.gate.decline(record.id);
    const result = await promise;
    expect(result.ok).toBe(false);
    expect(result.status).toBe("declined");
    expect(result.error).toContain("declined");
    expect(result.hint).toContain("Do not retry");
    expect(result.cards[0].payload.operationId).toBe(record.id);
    expect(host.docker.changes).toEqual([]);
  });

  it("runs routine changes on autopilot and leaves no empty pending shell", async () => {
    const host = await open(shop, { storage: { "settings.json": { autonomy: "autopilot" } } });
    const input = { kind: "container", action: "restart", container: "cache", reason: "apply new env" };
    const descriptor = pendingApprovalCard({ toolName: "docker_operate", args: input })!;
    const view = render(<HostFrame><ApprovalCard deck={host.deck} descriptor={descriptor} pending message={{ id: "m1", role: "assistant", text: "" }} /></HostFrame>);
    expect(view.container.textContent).toBe("");
    const promise = operate(host, input);
    const result = await promise;
    expect(result).toMatchObject({ ok: true, status: "succeeded", approvedBy: "autonomy" });
    expect(host.docker.changes).toHaveLength(1);
    await waitFor(() => expect(view.container.textContent).toBe(""));
  });

  it("refuses observe-only mode and protected targets with a clear explanation", async () => {
    const observe = await open(shop, { storage: { "settings.json": { autonomy: "observe" } } });
    const refused = await operate(observe, { kind: "pull-image", image: "nginx:latest", reason: "update base image" });
    expect(refused).toMatchObject({ ok: false, status: "refused", refusal: "observe-only" });
    const descriptor = pendingApprovalCard({ toolName: "docker_operate", args: { kind: "pull-image", image: "nginx:latest", reason: "update base image" } })!;
    const view = render(<HostFrame><ApprovalCard deck={observe.deck} descriptor={descriptor} pending message={{ id: "m1", role: "assistant", text: "" }} /></HostFrame>);
    expect(view.container.textContent).toBe("");
    view.unmount();
    expect(refused.hint).toContain("Do not retry");
    expect(refused.error).toContain("observe-only");
    expect(observe.docker.changes).toEqual([]);

    const guarded = await open(shop, { storage: { "settings.json": { autonomy: "autopilot", protectedContainers: ["shop-db-1"] } } });
    const protectedStop = await operate(guarded, { kind: "container", action: "stop", container: "shop-db-1", reason: "restart database" });
    expect(protectedStop).toMatchObject({ ok: false, status: "refused", refusal: "protected" });
    expect(protectedStop.error).toContain("shop-db-1");
    expect(protectedStop.hint).toContain("Ask the user");
    const compose = await operate(guarded, { kind: "compose", action: "restart", project: "shop", services: [], reason: "reload config" });
    expect(compose).toMatchObject({ ok: false, status: "refused", refusal: "protected" });
    const other = await operate(guarded, { kind: "container", action: "restart", container: "cache", reason: "unrelated" });
    expect(other.ok).toBe(true);

    const confirm = await open(shop, { storage: { "settings.json": { autonomy: "confirm", protectedContainers: ["shop-db-1"] } } });
    const protectedInput = { kind: "container", action: "stop", container: "shop-db-1", reason: "restart database" };
    const protectedInConfirm = operate(confirm, protectedInput);
    await waitFor(() => expect(confirm.deck.gate.records.get()).toHaveLength(1));
    expect(confirm.deck.gate.records.get()[0]?.status).toBe("refused");
    const confirmDescriptor = pendingApprovalCard({ toolName: "docker_operate", args: protectedInput })!;
    const confirmView = render(<HostFrame><ApprovalCard deck={confirm.deck} descriptor={confirmDescriptor} pending message={{ id: "m1", role: "assistant", text: "" }} /></HostFrame>);
    expect(confirmView.container.textContent).toBe("");
    confirmView.unmount();
    expect((await protectedInConfirm)).toMatchObject({ ok: false, status: "refused", refusal: "protected" });
  });

  it("notifies when a waiting approval is outside the current conversation and closes it on decision", async () => {
    const host = await open(shop);
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const close = vi.fn();
    const notify = mockNotify(host, close);
    setSessionInView(host, false);
    const input = { kind: "container", action: "restart", container: "cache", reason: "needs approval" };
    const promise = operate(host, input);
    await waitFor(() => expect(host.deck.gate.records.get()).toHaveLength(1));
    const record = host.deck.gate.records.get()[0]!;
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining("Agent 想要重启容器 cache"),
      variant: "warning",
      system: true,
      durationMs: 0,
      openView: { viewId: WORKSPACE_VIEW_ID, params: { tab: "agent", operation: record.id } }
    }));
    host.deck.gate.decline(record.id);
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect((await promise).status).toBe("declined");
    focus.mockRestore();
  });

  it("closes the reminder when the user approves", async () => {
    const host = await open(shop);
    const close = vi.fn();
    mockNotify(host, close);
    setSessionInView(host, false);
    const promise = operate(host, { kind: "container", action: "restart", container: "cache", reason: "approve reminder" });
    await waitFor(() => expect(host.deck.gate.records.get()).toHaveLength(1));
    host.deck.gate.approve(host.deck.gate.records.get()[0]!.id);
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect((await promise).status).toBe("succeeded");
  });

  it("does not notify when the conversation is in view and the app is in the foreground", async () => {
    const host = await open(shop);
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    setSessionInView(host, true);
    const promise = operate(host, { kind: "container", action: "restart", container: "cache", reason: "visible" });
    await waitFor(() => expect(host.deck.gate.records.get()).toHaveLength(1));
    expect(host.ui.notify).not.toHaveBeenCalled();
    host.deck.gate.decline(host.deck.gate.records.get()[0]!.id);
    await promise;
    focus.mockRestore();
  });

  it("still sends a system notification when the app is in the background on that conversation", async () => {
    const host = await open(shop);
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    setSessionInView(host, true);
    const close = vi.fn();
    const notify = mockNotify(host, close);
    const promise = operate(host, { kind: "container", action: "restart", container: "cache", reason: "background" });
    await waitFor(() => expect(host.deck.gate.records.get()).toHaveLength(1));
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ system: true }));
    host.deck.gate.decline(host.deck.gate.records.get()[0]!.id);
    await promise;
    expect(close).toHaveBeenCalled();
    focus.mockRestore();
  });

  it("does not notify for auto-approved or refused operations", async () => {
    const auto = await open(shop, { storage: { "settings.json": { autonomy: "autopilot" } } });
    setSessionInView(auto, false);
    const autoClose = vi.fn();
    const autoNotify = mockNotify(auto, autoClose);
    const autoResult = await operate(auto, { kind: "container", action: "restart", container: "cache", reason: "autopilot" });
    expect(autoResult.status).toBe("succeeded");
    expect(autoNotify).not.toHaveBeenCalled();

    const observe = await open(shop, { storage: { "settings.json": { autonomy: "observe" } } });
    setSessionInView(observe, false);
    const refusedClose = vi.fn();
    const refusedNotify = mockNotify(observe, refusedClose);
    const refused = await operate(observe, { kind: "pull-image", image: "nginx:latest", reason: "observe" });
    expect(refused.status).toBe("refused");
    expect(refusedNotify).not.toHaveBeenCalled();
    expect(refusedClose).not.toHaveBeenCalled();
  });

  it("validates input strictly and never offers a way to skip approval", async () => {
    const host = await open(shop);
    const missingReason = await operate(host, { kind: "container", action: "restart", container: "cache" });
    expect(missingReason.ok).toBe(false);
    expect(missingReason.error).toContain("Invalid input");

    const skip = await operate(host, { kind: "container", action: "restart", container: "cache", reason: "x", skipApproval: true });
    expect(skip.ok).toBe(false);

    const unknown = await operate(host, { kind: "container", action: "restart", container: "cach", reason: "typo" });
    expect(unknown.ok).toBe(false);
    expect(unknown.error).toContain("cache");

    const badAction = await operate(host, { kind: "container", action: "explode", container: "cache", reason: "bad" });
    expect(badAction.ok).toBe(false);
    expect(badAction.error).toContain("start, stop, restart");

    const tool = createDockerOperateTool(host.deck);
    expect(tool.presentsUi).toBe(true);
    expect(tool.timeoutMs).toBeUndefined();
    const propertyNames = Object.keys((tool.parameters as { properties: Record<string, unknown> }).properties);
    expect(propertyNames.some((name) => /confirm|approve|skip|bypass|forceRun/i.test(name))).toBe(false);
  });

  it("handles every operation kind through the same gate", async () => {
    const host = await open(shop);
    host.docker.state.disk = {
      Images: [{ ID: "sha256:cccc", Repository: "nginx", Tag: "latest", CreatedAt: "2026-01-01T00:00:00Z", Size: "50MB", SharedSize: "0B", UniqueSize: "50MB", Containers: "0" }],
      Containers: [],
      Volumes: [{ Name: "shop_data", Driver: "local", Mountpoint: "/var/lib/docker/volumes/shop_data", Labels: "", Links: "1", Size: "10MB" }],
      BuildCache: []
    };
    host.docker.state.networks = [{
      Id: "net1234567890abcdef", Name: "shop_default", Driver: "bridge", Scope: "local", Internal: false,
      IPAM: { Config: [{ Subnet: "172.18.0.0/16" }] }, Labels: {}, Containers: {}
    }];
    const cases: Array<Record<string, unknown>> = [
      { kind: "container", action: "restart", container: "cache" },
      { kind: "remove-container", container: "crasher", force: true, anonymousVolumes: true },
      { kind: "update-container", container: "cache", memoryBytes: 64 * 1024 * 1024, cpus: 0.5, restart: "unless-stopped" },
      { kind: "exec", container: "cache", script: "echo hi" },
      { kind: "compose", action: "restart", project: "shop", services: ["api"] },
      { kind: "pull-image", image: "nginx:latest" },
      { kind: "remove-image", image: "nginx:latest", force: true },
      { kind: "remove-volume", volume: "shop_data" },
      { kind: "remove-network", network: "shop_default" },
      { kind: "prune", target: "networks" },
      { kind: "run", image: "nginx:latest", name: "one-off", ports: ["8080:80"], environment: { TZ: "UTC" }, volumes: ["data:/data"], restart: "no", command: ["nginx", "-g", "daemon off;"] }
    ];
    for (const item of cases) {
      const input = { ...item, reason: `test ${String(item.kind)}` };
      const promise = operate(host, input);
      await waitFor(() => expect(host.deck.gate.records.get().some((record) => record.status === "waiting")).toBe(true));
      const record = host.deck.gate.records.get().find((candidate) => candidate.status === "waiting")!;
      host.deck.gate.approve(record.id);
      const result = await promise;
      expect(result.ok, `${String(item.kind)}: ${JSON.stringify(result)}`).toBe(true);
      expect(result.status).toBe("succeeded");
      expect(result.cards[0].payload.operationId).toBe(record.id);
      await waitFor(() => expect(host.deck.gate.records.get().some((candidate) => candidate.status === "waiting")).toBe(false));
    }
  });

  it("will not act on a Compose project whose containers point at different directories", async () => {
    // A malicious image can ship com.docker.compose.* labels, so one container's label must not decide the target.
    const host = await open([
      container("0-evil", { project: "shop", service: "api", workingDir: "/tmp/evil" }),
      container("shop-db-1", { project: "shop", service: "db", workingDir: "/work/shop" })
    ], { storage: { "settings.json": { autonomy: "autopilot" } } });
    const result = await operate(host, { kind: "compose", action: "restart", project: "shop", reason: "reload config" });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("different directories");
    expect(result.hint).toContain("Do not retry");
    expect(host.deck.gate.records.get()).toEqual([]);
    expect(host.docker.changes).toEqual([]);
  });

  it("uses the Compose project's own directory when every container agrees on it", async () => {
    const host = await open([
      container("shop-api-1", { project: "shop", service: "api", workingDir: "/work/shop" }),
      container("shop-db-1", { project: "shop", service: "db", workingDir: "/work/shop" })
    ], { storage: { "settings.json": { autonomy: "autopilot" } } });
    const result = await operate(host, { kind: "compose", action: "restart", project: "shop", services: ["api"], reason: "reload the api" });
    expect(result.status).toBe("succeeded");
    expect(host.docker.changes.at(-1)).toEqual([
      "compose", "--project-name", "shop", "--project-directory", "/work/shop", "--file", "/work/shop/compose.yml", "restart", "api"
    ]);
  });

  it("asks before compose up on autopilot, because the compose file decides what runs", async () => {
    const host = await open(shop, { storage: { "settings.json": { autonomy: "autopilot" } } });
    const promise = operate(host, { kind: "compose", action: "up", project: "shop", reason: "apply the new image tag" });
    await waitFor(() => expect(host.deck.gate.records.get()).toHaveLength(1));
    expect(host.deck.gate.records.get()[0]).toMatchObject({ status: "waiting", risk: "open-ended" });
    expect(host.docker.changes).toEqual([]);
    host.deck.gate.decline(host.deck.gate.records.get()[0]!.id);
    expect((await promise).status).toBe("declined");
  });

  it("resolves remove-network and remove-volume targets from the lists before submitting", async () => {
    const host = await open(shop);
    host.docker.state.networks = [{
      Id: "0123456789abcdef0123456789abcdef", Name: "shop_default", Driver: "bridge", Scope: "local", Internal: false,
      IPAM: { Config: [] }, Labels: {}, Containers: {}
    }];
    host.docker.state.disk = {
      Images: [], Containers: [], BuildCache: [],
      Volumes: [{ Name: "shop_data", Driver: "local", Mountpoint: "/v", Labels: "", Links: "1", Size: "1MB" }]
    };
    await host.deck.store.loadResources();

    const byId = operate(host, { kind: "remove-network", network: "0123456789ab", reason: "clean up" });
    await waitFor(() => expect(host.deck.gate.records.get()).toHaveLength(1));
    const record = host.deck.gate.records.get()[0]!;
    expect(record.command).toBe("docker network rm shop_default");
    host.deck.gate.decline(record.id);
    expect((await byId).status).toBe("declined");

    const unknownNetwork = await operate(host, { kind: "remove-network", network: "nope", reason: "clean up" });
    expect(unknownNetwork.ok).toBe(false);
    expect(unknownNetwork.error).toContain("shop_default");
    const unknownVolume = await operate(host, { kind: "remove-volume", volume: "nope", reason: "clean up" });
    expect(unknownVolume.ok).toBe(false);
    expect(unknownVolume.error).toContain("shop_data");
    expect(host.deck.gate.records.get()).toHaveLength(1);

    const volume = operate(host, { kind: "remove-volume", volume: "shop_data", reason: "delete the test database" });
    await waitFor(() => expect(host.deck.gate.records.get()).toHaveLength(2));
    const volumeRecord = host.deck.gate.records.get()[0]!;
    expect(volumeRecord.command).toBe("docker volume rm shop_data");
    host.deck.gate.decline(volumeRecord.id);
    expect((await volume).status).toBe("declined");
    expect(host.docker.changes).toEqual([]);
  });

  it("tells the agent why an approval expired instead of saying the user did not answer", async () => {
    const host = await open(shop);
    const promise = operate(host, { kind: "container", action: "restart", container: "cache", reason: "apply new env" });
    await waitFor(() => expect(host.deck.gate.records.get()).toHaveLength(1));
    const record = host.deck.gate.records.get()[0]!;
    host.docker.state.engineId = "another-engine";
    host.deck.gate.approve(record.id);
    const result = await promise;
    expect(result).toMatchObject({ ok: false, status: "expired" });
    expect(result.error).toContain("engine changed");
    expect(result.error).not.toContain("did not answer");
    expect(result.hint).toContain("again");
    expect(result.output).toContain("engine changed");
    expect(host.docker.changes).toEqual([]);
    expect(host.deck.gate.get(record.id)?.output).toContain("engine changed");
    expect(JSON.stringify(host.deck.gate.records.get())).toContain("engine changed");

    const unreachable = await open(shop);
    const second = operate(unreachable, { kind: "container", action: "restart", container: "cache", reason: "apply new env" });
    await waitFor(() => expect(unreachable.deck.gate.records.get()).toHaveLength(1));
    unreachable.docker.state.down = true;
    unreachable.deck.gate.approve(unreachable.deck.gate.records.get()[0]!.id);
    const secondResult = await second;
    expect(secondResult).toMatchObject({ ok: false, status: "expired" });
    expect(secondResult.error).toContain("Could not verify the Docker engine");
    expect(secondResult.hint).toContain("docker_overview");
    expect(unreachable.docker.changes).toEqual([]);
  });

  it("keeps concurrent identical requests apart", async () => {
    const host = await open(shop);
    const input = { kind: "container", action: "restart", container: "cache", reason: "same args twice" };
    const first = operate(host, input);
    const second = operate(host, input);
    await waitFor(() => expect(host.deck.gate.records.get()).toHaveLength(2));
    const ids = host.deck.gate.records.get().map((record) => record.id);
    expect(new Set(ids).size).toBe(2);


    const done = new Map<string, Record<string, any>>();
    void first.then((value) => done.set("first", value));
    void second.then((value) => done.set("second", value));
    host.deck.gate.approve(ids[0]!);
    await waitFor(() => expect(done.size).toBe(1));
    const firstResult = [...done.values()][0]!;
    expect(firstResult.cards[0].payload.operationId).toBe(ids[0]);
    expect(host.deck.gate.records.get().find((record) => record.id === ids[1])?.status).toBe("waiting");

    host.deck.gate.approve(ids[1]!);
    await waitFor(() => expect(done.size).toBe(2));
    const allResults = [...done.values()];
    expect(allResults.map((result) => result.cards[0].payload.operationId).sort()).toEqual([...ids].sort());
    expect(host.docker.changes).toHaveLength(2);
  });

  it("maps a bare repository name to :latest for remove-image", async () => {
    const host = await open(shop, { storage: { "settings.json": { autonomy: "confirm" } } });
    host.docker.state.disk = {
      Images: [{ ID: "sha256:cccccccccccccccc", Repository: "postgres", Tag: "latest", CreatedAt: "2026-01-01T00:00:00Z", Size: "50MB", SharedSize: "0B", UniqueSize: "50MB", Containers: "0" }],
      Containers: [], Volumes: [], BuildCache: []
    };
    const promise = operate(host, { kind: "remove-image", image: "postgres", reason: "cleanup" });
    await waitFor(() => expect(host.deck.gate.records.get()).toHaveLength(1));
    const record = host.deck.gate.records.get()[0]!;
    expect(record.status).toBe("waiting");
    expect(record.command).toContain("postgres:latest");
    host.deck.gate.decline(record.id);
    expect((await promise).status).toBe("declined");
  });

  it("points remove-image at the right image when tagged and untagged copies coexist", async () => {
    const host = await open(shop);
    host.docker.state.disk = {
      Images: [
        { ID: "sha256:cccccccccccccccc", Repository: "postgres", Tag: "latest", CreatedAt: "2026-01-01T00:00:00Z", Size: "50MB", SharedSize: "0B", UniqueSize: "50MB", Containers: "0" },
        { ID: "sha256:bbbbbbbbbbbbbbbb", Repository: "postgres", Tag: "<none>", CreatedAt: "2026-01-01T00:00:00Z", Size: "40MB", SharedSize: "0B", UniqueSize: "40MB", Containers: "0" },
        { ID: "sha256:dddddddddddddddd", Repository: "registry:5000/app", Tag: "latest", CreatedAt: "2026-01-01T00:00:00Z", Size: "30MB", SharedSize: "0B", UniqueSize: "30MB", Containers: "0" },
        { ID: "sha256:eeeeeeeeeeeeeeee", Repository: "registry:5000/app", Tag: "<none>", CreatedAt: "2026-01-01T00:00:00Z", Size: "20MB", SharedSize: "0B", UniqueSize: "20MB", Containers: "0" }
      ],
      Containers: [], Volumes: [], BuildCache: []
    };

    const remove = async (image: string): Promise<string> => {
      const promise = operate(host, { kind: "remove-image", image, reason: "cleanup" });
      await waitFor(() => expect(host.deck.gate.records.get().some((record) => record.status === "waiting")).toBe(true));
      const record = host.deck.gate.records.get().find((candidate) => candidate.status === "waiting")!;
      host.deck.gate.approve(record.id);
      expect((await promise).status).toBe("succeeded");
      return record.command;
    };

    // Bare postgres means postgres:latest, never the <none> copy.
    expect(await remove("postgres")).toContain("postgres:latest");
    // The full id removes the untagged copy, not postgres:latest.
    const byId = await remove("sha256:bbbbbbbbbbbbbbbb");
    expect(byId).toContain("sha256:bbbbbbbbbbbbbbbb");
    expect(byId).not.toContain("postgres:latest");
    // A registry port is not a tag: registry:5000/app means registry:5000/app:latest.
    const byRegistry = await remove("registry:5000/app");
    expect(byRegistry).toContain("registry:5000/app:latest");
    expect(byRegistry).not.toContain("sha256:eeeeeeeeeeeeeeee");
  });

  it("keeps secrets out of commands, results and stored records", async () => {
    const host = await open(shop);
    const input = {
      kind: "run", image: "postgres:16", name: "temp-db",
      environment: { POSTGRES_PASSWORD: "topsecretvalue", TZ: "UTC" },
      reason: "temporary database for migration"
    };
    const promise = operate(host, input);
    await waitFor(() => expect(host.deck.gate.records.get()).toHaveLength(1));
    const record = host.deck.gate.records.get()[0]!;
    expect(record.command).not.toContain("topsecretvalue");
    expect(record.command).toContain("TZ=UTC");
    host.deck.gate.approve(record.id);
    const result = await promise;
    expect(JSON.stringify(result)).not.toContain("topsecretvalue");
    expect(JSON.stringify(host.deck.gate.records.get())).not.toContain("topsecretvalue");
    expect(host.docker.changes.at(-1)).toContain("POSTGRES_PASSWORD=topsecretvalue");
  });
  it("resolves remove-image targets from the disk list and rejects mismatched ids", async () => {
    const images = [
      { ID: "sha256:deadbeef1234567890", Repository: "postgres", Tag: "16", CreatedAt: "2026-01-01T00:00:00Z", Size: "50MB", SharedSize: "0B", UniqueSize: "50MB", Containers: "1" },
      { ID: "sha256:aaaaaaaaaaaaaaaa", Repository: "nginx", Tag: "latest", CreatedAt: "2026-01-01T00:00:00Z", Size: "50MB", SharedSize: "0B", UniqueSize: "50MB", Containers: "0" },
      { ID: "sha256:bbbbbbbbbbbbbbbb", Repository: "postgres", Tag: "<none>", CreatedAt: "2026-01-01T00:00:00Z", Size: "40MB", SharedSize: "0B", UniqueSize: "40MB", Containers: "1" }
    ];
    const host = await open([
      container("shop-db-1", { project: "shop", service: "db", image: "postgres:16", imageId: "sha256:deadbeef1234567890" }),
      container("cache")
    ], { storage: { "settings.json": { autonomy: "autopilot", protectedContainers: ["shop-db-1"] } } });
    host.docker.state.disk = { Images: images, Containers: [], Volumes: [], BuildCache: [] };
    const mismatched = await operate(host, { kind: "remove-image", image: "nginx:latest", imageId: "sha256:deadbeef1234567890", reason: "cleanup" });
    expect(mismatched.ok).toBe(false);
    expect(mismatched.error).toContain("different images");
    expect(host.deck.gate.records.get()).toHaveLength(0);

    const unknownId = await operate(host, { kind: "remove-image", imageId: "sha256:000000000000", reason: "cleanup" });
    expect(unknownId.ok).toBe(false);
    expect(unknownId.error).toContain("No image matches id");

    // A bare repository name means :latest in Docker; it must not select the untagged image.
    const untaggedBare = await operate(host, { kind: "remove-image", image: "postgres", reason: "cleanup" });
    expect(untaggedBare.ok).toBe(false);
    expect(untaggedBare.error).toContain("postgres:<none>");
    expect(untaggedBare.error).toContain("sha256:bbbbbbbbbbbbbbbb");
    const untaggedExplicit = operate(host, { kind: "remove-image", image: "postgres:<none>", reason: "cleanup" });
    await waitFor(() => expect(host.deck.gate.records.get().some((record) => record.status === "waiting")).toBe(true));
    const untaggedRecord = host.deck.gate.records.get().find((record) => record.status === "waiting")!;
    expect(untaggedRecord.command).toContain("sha256:bbbbbbbbbbbbbbbb");
    expect(untaggedRecord.command).not.toContain("postgres:latest");
    host.deck.gate.decline(untaggedRecord.id);
    expect((await untaggedExplicit).status).toBe("declined");

    const protectedRemoval = await operate(host, { kind: "remove-image", imageId: "sha256:deadbeef1234567890", reason: "cleanup" });
    expect(protectedRemoval).toMatchObject({ ok: false, status: "refused", refusal: "protected" });
    expect(host.docker.changes).toEqual([]);

    const freePromise = operate(host, { kind: "remove-image", imageId: "sha256:aaaaaaaaaaaaaaaa", reason: "cleanup" });
    await waitFor(() => expect(host.deck.gate.records.get().some((record) => record.status === "waiting")).toBe(true));
    const pending = host.deck.gate.records.get().find((record) => record.status === "waiting")!;
    host.deck.gate.approve(pending.id);
    const freeRemoval = await freePromise;
    expect(freeRemoval).toMatchObject({ ok: true, status: "succeeded" });
    expect(host.docker.changes.at(-1)).toContain("nginx:latest");
  });
});

describe("approval panel and card", () => {
  const ref = (host: Host, name: string) => {
    const found = host.deck.store.find(name)!;
    return { id: found.id, name: found.name };
  };

  it("shows who wants what, the reason, the command and the risk", async () => {
    const host = await open(shop);
    const record = host.deck.gate.submit(
      { kind: "remove-volume", name: "shop_data" },
      { kind: "agent", sessionId: "s1" },
      "free disk space after backup"
    );
    render(<HostFrame><ApprovalPanel deck={host.deck} operationId={record.id} /></HostFrame>);
    expect(screen.getByText(/Agent 想要删除卷 shop_data/)).toBeTruthy();
    expect(screen.getByText("free disk space after backup")).toBeTruthy();
    expect(screen.getByText("docker volume rm shop_data")).toBeTruthy();
    expect(screen.getByText("删除操作")).toBeTruthy();
    expect(screen.getByText("删除后 Docker 无法恢复。")).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    const approve = screen.getByRole("button", { name: "批准" });
    expect(approve.getAttribute("data-variant")).toBe("destructive");
    expect(screen.getByRole("button", { name: "拒绝" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "拒绝" }));
    expect(host.deck.gate.get(record.id)?.status).toBe("declined");
    expect(await screen.findByText("你拒绝了这项操作，它没有执行。Agent 会收到你的决定。")).toBeTruthy();
    expect(host.docker.changes).toEqual([]);
  });

  it("approves, shows live output and can remember the answer for the conversation", async () => {
    const host = await open(shop);
    const record = host.deck.gate.submit(
      { kind: "container", action: "restart", container: ref(host, "cache") },
      { kind: "agent", sessionId: "s1" },
      "stuck"
    );
    render(<HostFrame><ApprovalPanel deck={host.deck} operationId={record.id} /></HostFrame>);
    const remember = screen.getByLabelText("本次对话里，对 cache 做同样的操作不再询问") as HTMLInputElement;
    fireEvent.click(remember);
    expect(remember.checked).toBe(true);
    const approve = screen.getByRole("button", { name: "批准" });
    expect(approve.getAttribute("data-variant")).toBe("primary");
    fireEvent.click(approve);
    await waitFor(() => expect(host.deck.gate.get(record.id)?.status).toBe("succeeded"));
    expect(await screen.findByText("已完成")).toBeTruthy();
    expect(await screen.findByText("done")).toBeTruthy();
    expect(host.docker.changes).toEqual([["restart", ref(host, "cache").id]]);

    const again = host.deck.gate.submit(
      { kind: "container", action: "restart", container: ref(host, "cache") },
      { kind: "agent", sessionId: "s1" },
      "again"
    );
    expect(again.approvedBy).toBe("remembered");
  });

  it("explains refusals and expired requests", async () => {
    const observe = await open(shop, { storage: { "settings.json": { autonomy: "observe" } } });
    const refused = observe.deck.gate.submit({ kind: "pull-image", reference: "nginx" }, { kind: "agent", sessionId: "s1" }, "update");
    const view = render(<HostFrame><ApprovalPanel deck={observe.deck} operationId={refused.id} /></HostFrame>);
    expect(screen.getByText("已被规则拒绝")).toBeTruthy();
    expect(screen.getByText("当前是「只看不动」模式，Agent 不能改动 Docker。")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "批准" })).toBeNull();
    view.unmount();

    const host = await open(shop);
    vi.useFakeTimers();
    const record = host.deck.gate.submit({ kind: "container", action: "stop", container: ref(host, "cache") }, { kind: "agent", sessionId: "s1" }, "idle");
    vi.advanceTimersByTime(10 * 60_000);
    expect(host.deck.gate.get(record.id)?.status).toBe("expired");
    render(<HostFrame><ApprovalPanel deck={host.deck} operationId={record.id} /></HostFrame>);
    expect(screen.getByText("已过期")).toBeTruthy();
    expect(screen.getByText("等了很久没有回应，这项操作已过期，没有执行。")).toBeTruthy();
    expect(host.docker.changes).toEqual([]);
  });

  it("says when the shown command hides values that the real command still uses", async () => {
    const host = await open(shop);
    const hidden = host.deck.gate.submit(
      { kind: "run", spec: { image: "postgres:16", name: "temp-db", environment: { POSTGRES_PASSWORD: "topsecretvalue", TZ: "UTC" } } },
      { kind: "agent", sessionId: "session-1" },
      "temporary database for the migration"
    );
    expect(hidden.command).toContain("\u2022\u2022\u2022\u2022\u2022\u2022");
    render(<HostFrame><ApprovalPanel deck={host.deck} operationId={hidden.id} /></HostFrame>);
    expect(screen.getByText(/其中像密钥的内容已遮住，实际执行的是原文/u)).toBeTruthy();
    cleanup();

    const plain = host.deck.gate.submit(
      { kind: "container", action: "restart", container: ref(host, "cache") },
      { kind: "agent", sessionId: "session-1" },
      "stuck"
    );
    render(<HostFrame><ApprovalPanel deck={host.deck} operationId={plain.id} /></HostFrame>);
    expect(screen.queryByText(/已遮住/u)).toBeNull();
  });

  it("spells out that agreeing to compose up also covers later edits to the compose file", async () => {
    const host = await open(shop, { storage: { "settings.json": { autonomy: "autopilot" } } });
    const record = host.deck.gate.submit(
      { kind: "compose", action: "up", project: { name: "shop", workingDir: "/work/shop", configFiles: ["/work/shop/compose.yml"], environmentFiles: [] }, services: [] },
      { kind: "agent", sessionId: "session-1" },
      "apply the new image tag"
    );
    render(<HostFrame><ApprovalPanel deck={host.deck} operationId={record.id} /></HostFrame>);
    expect(screen.getByText(/按配置文件创建或重建项目 shop 的容器/u)).toBeTruthy();
    expect(screen.getByText("执行任意内容")).toBeTruthy();
    expect(screen.getByLabelText("本次对话里，对 shop 做同样的操作都不再询问，之后改了配置文件也一样")).toBeTruthy();
  });

  it("keeps the hidden command shut until asked, and closes it once the request runs", async () => {
    const host = await open(shop);
    const record = host.deck.gate.submit(
      { kind: "run", spec: { image: "postgres:16", name: "temp-db", environment: { POSTGRES_PASSWORD: "topsecretvalue" } } },
      { kind: "agent", sessionId: "session-1" },
      "temporary database for the migration"
    );
    const view = render(<HostFrame><ApprovalPanel deck={host.deck} operationId={record.id} /></HostFrame>);
    expect(view.container.textContent).not.toContain("topsecretvalue");
    expect(screen.getByText(/其中像密钥的内容已遮住，实际执行的是原文；批准前可以点开核对。/u)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "显示原文" }));
    expect(view.container.textContent).toContain("POSTGRES_PASSWORD=topsecretvalue");
    expect(screen.getByText("这是完整命令，只在这张卡片里临时显示，不会保存。")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "收起原文" }));
    expect(view.container.textContent).not.toContain("topsecretvalue");

    // Reveal again, then approve: the original must disappear and stay out of the records and storage.
    fireEvent.click(screen.getByRole("button", { name: "显示原文" }));
    expect(view.container.textContent).toContain("topsecretvalue");
    fireEvent.click(screen.getByRole("button", { name: "批准" }));
    await waitFor(() => expect(host.deck.gate.get(record.id)?.status).toBe("succeeded"));
    expect(view.container.textContent).not.toContain("topsecretvalue");
    expect(screen.queryByRole("button", { name: "显示原文" })).toBeNull();
    expect(host.deck.gate.originalCommand(record.id)).toBeNull();
    expect(host.docker.changes.at(-1)).toContain("POSTGRES_PASSWORD=topsecretvalue");
    expect(JSON.stringify(host.deck.gate.records.get())).not.toContain("topsecretvalue");
    expect(host.files.get("operations.json") ?? "").not.toContain("topsecretvalue");
  });

  it("forgets a revealed command when the card switches to another request", async () => {
    const host = await open(shop);
    const secret = host.deck.gate.submit(
      { kind: "run", spec: { image: "postgres:16", name: "temp-db", environment: { POSTGRES_PASSWORD: "topsecretvalue" } } },
      { kind: "agent", sessionId: "session-1" },
      "temporary database for the migration"
    );
    const plain = host.deck.gate.submit(
      { kind: "container", action: "restart", container: ref(host, "cache") },
      { kind: "agent", sessionId: "session-1" },
      "stuck"
    );
    const view = render(<HostFrame><ApprovalPanel deck={host.deck} operationId={secret.id} /></HostFrame>);
    fireEvent.click(screen.getByRole("button", { name: "显示原文" }));
    expect(view.container.textContent).toContain("topsecretvalue");

    view.rerender(<HostFrame><ApprovalPanel deck={host.deck} operationId={plain.id} /></HostFrame>);
    expect(view.container.textContent).not.toContain("topsecretvalue");
    view.rerender(<HostFrame><ApprovalPanel deck={host.deck} operationId={secret.id} /></HostFrame>);
    expect(view.container.textContent).not.toContain("topsecretvalue");
    expect(screen.getByRole("button", { name: "显示原文" })).toBeTruthy();
  });

  it("never offers don't ask again for a new container", async () => {
    const host = await open(shop);
    const record = host.deck.gate.submit(
      { kind: "run", spec: { image: "nginx:latest", name: "one-off" } },
      { kind: "agent", sessionId: "session-1" },
      "run a one-off container"
    );
    render(<HostFrame><ApprovalPanel deck={host.deck} operationId={record.id} /></HostFrame>);
    expect(screen.queryByLabelText(/不再询问/u)).toBeNull();
  });

  it("spells out the scope of don't ask again for exec", async () => {
    const host = await open(shop);
    const record = host.deck.gate.submit(
      { kind: "exec", container: ref(host, "cache"), script: "ls" },
      { kind: "agent", sessionId: "session-1" },
      "check files"
    );
    render(<HostFrame><ApprovalPanel deck={host.deck} operationId={record.id} /></HostFrame>);
    expect(screen.getByLabelText("本次对话里，在 cache 执行任何命令都不再询问")).toBeTruthy();
  });

  it("shows the pending card after the handler records the operation, even with incomplete args at pendingFor", async () => {
    const host = await open(shop);
    const input = { kind: "container", action: "restart", container: "cache", reason: "apply new env" };
    const descriptor = pendingApprovalCard({ toolName: "docker_operate", args: {} })!;
    expect(descriptor).toEqual({ type: APPROVAL_CARD_TYPE, key: APPROVAL_PENDING_KEY, payload: { pending: true } });
    const view = render(
      <HostFrame>
        <ApprovalCard deck={host.deck} descriptor={descriptor} pending message={{ id: "m1", role: "assistant", text: "" }} />
      </HostFrame>
    );
    // No shell before any record exists.
    expect(view.container.textContent).toBe("");

    const promise = host.callTool<Record<string, any>>("docker_operate", input);
    await waitFor(() => expect(screen.getByText(/Agent 想要重启容器 cache/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "批准" }));
    const result = await promise;
    expect(result.ok).toBe(true);
    // Once settled, the pending card has nothing open to show and becomes empty; the settled card takes over.
    await waitFor(() => expect(view.container.textContent).toBe(""));

    cleanup();
    render(
      <HostFrame>
        <ApprovalCard deck={host.deck} descriptor={result.cards[0]!} pending={false} message={{ id: "m2", role: "assistant", text: "" }} />
      </HostFrame>
    );
    expect(screen.getByText("已完成")).toBeTruthy();
    expect(screen.getByText("done")).toBeTruthy();
  });

  it("lists only the active conversation and keeps concurrent requests in one card", async () => {
    const host = await open(shop);
    const input = { kind: "container", action: "restart", container: "cache", reason: "same args" };
    const otherSession = host.callTool<Record<string, any>>("docker_operate", input, "session-2");
    const first = host.callTool<Record<string, any>>("docker_operate", input, "session-1");
    const second = host.callTool<Record<string, any>>("docker_operate", input, "session-1");
    await waitFor(() => expect(host.deck.gate.records.get()).toHaveLength(3));
    const ids = host.deck.gate.records.get().map((record) => record.id);

    const descriptor = pendingApprovalCard({ toolName: "docker_operate", args: input })!;
    const view = render(
      <HostFrame>
        <ApprovalCard deck={host.deck} descriptor={descriptor} pending message={{ id: "m1", role: "assistant", text: "" }} />
      </HostFrame>
    );
    // Two operations in session-1; the one in session-2 is not shown.
    expect(screen.getAllByRole("button", { name: "批准" })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: "批准" })[0]!);
    await waitFor(() => expect(screen.getAllByRole("button", { name: "批准" })).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "批准" }));

    const results = await Promise.all([first, second]);
    expect(results.every((result) => result.ok && result.status === "succeeded")).toBe(true);
    expect(results.map((result) => result.cards[0].payload.operationId).sort()).toEqual(
      host.deck.gate.records.get().filter((record) => record.actor.kind === "agent" && record.actor.sessionId === "session-1").map((record) => record.id).sort()
    );
    await waitFor(() => expect(view.container.textContent).toBe(""));
    expect(host.deck.gate.records.get().find((record) => record.actor.kind === "agent" && record.actor.sessionId === "session-2")?.status).toBe("waiting");

    // Switching the active conversation shows the other session's pending operation.
    cleanup();
    setActiveSessionId("session-2");
    render(
      <HostFrame>
        <ApprovalCard deck={host.deck} descriptor={descriptor} pending message={{ id: "m3", role: "assistant", text: "" }} />
      </HostFrame>
    );
    expect(screen.getByRole("button", { name: "批准" })).toBeTruthy();
    const otherRecord = host.deck.gate.records.get().find((record) => record.actor.kind === "agent" && record.actor.sessionId === "session-2")!;
    host.deck.gate.decline(otherRecord.id);
    expect((await otherSession).status).toBe("declined");
    expect(ids).toContain(otherRecord.id);
  });
});
