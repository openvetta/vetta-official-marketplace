import tailwindcss from "@tailwindcss/vite";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { defineConfig } from "vite";
import { nodeCommand } from "./node-command";

/** Reads go to the real engine. Changes only reach the throwaway vdc-demo containers. */
const READS = /^(ps|info|inspect|container inspect|container diff|stats|events|logs|top|network ls|network inspect|system df|context ls|version|history|image inspect|image history|volume inspect|volume ls|image ls|images|compose ls)\b/u;
const isAllowed = (args: string[]): boolean => {
  const rest = args[0] === "--context" ? args.slice(2) : args;
  if (READS.test(rest.join(" "))) return true;
  if (rest[0] === "compose") return rest[2] === "vdc-demo";
  if (["start", "stop", "restart", "pause", "unpause", "kill", "rm", "update", "exec"].includes(rest[0]!)) return rest.some((arg) => demoIds.has(arg));
  return false;
};
const demoIds = new Set<string>();
const refresh = async () => { const { stdout } = await nodeCommand.run("docker", ["ps", "-aq", "--no-trunc", "--filter", "label=com.docker.compose.project=vdc-demo"]); for (const id of stdout.split("\n").filter(Boolean)) demoIds.add(id); };
const handles = new Map<string, Awaited<ReturnType<typeof nodeCommand.spawn>>>();

export default defineConfig({
  root: import.meta.dirname,
  define: { __DEMO_CWD__: JSON.stringify(`${import.meta.dirname}/demo`) },
  server: { port: 5199, strictPort: true, fs: { allow: [".."] } },
  esbuild: { jsx: "automatic", jsxImportSource: "react" },
  optimizeDeps: { esbuildOptions: { jsx: "automatic", jsxImportSource: "react" } },
  plugins: [tailwindcss(), {
    name: "docker-bridge",
    configureServer(server) {
      // Serve the locale files live and reload when they change, so edits show without a restart.
      const localesDir = resolve(import.meta.dirname, "../locales");
      server.watcher.add(localesDir);
      const reloadLocales = (file: string): void => { if (file.startsWith(localesDir) && file.endsWith(".json")) server.ws.send({ type: "full-reload" }); };
      server.watcher.on("add", reloadLocales);
      server.watcher.on("unlink", reloadLocales);
      server.watcher.on("change", reloadLocales);
      server.middlewares.use("/preview-locale", async (request, response) => {
        const lang = new URL(request.url ?? "", "http://localhost").searchParams.get("lang") ?? "zh";
        const safeLang = /^[a-z-]+$/iu.test(lang) ? lang : "zh";
        const catalog: Record<string, string> = {};
        try {
          Object.assign(catalog, JSON.parse(await readFile(join(localesDir, `${safeLang}.json`), "utf8")) as Record<string, string>);
        } catch { /* the file may be mid-write */ }
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(catalog));
      });
      server.middlewares.use("/api", async (request, response) => {
        let body = ""; for await (const chunk of request) body += chunk;
        const { args = [], options, id } = JSON.parse(body || "{}") as { args?: string[]; options?: { timeoutMs?: number }; id?: string };
        const send = (value: unknown, status = 200) => { response.statusCode = status; response.end(JSON.stringify(value)); };
        try {
          if (request.url === "/status") return send(await handles.get(id!)!.status());
          if (request.url === "/stop") { await handles.get(id!)!.stop(); return send({}); }
          await refresh();
          if (!isAllowed(args)) return send({ error: `Preview only changes vdc-demo: docker ${args.join(" ")}` }, 403);
          if (request.url === "/spawn") { const handle = await nodeCommand.spawn("docker", args); handles.set(handle.spawnId, handle); return send({ spawnId: handle.spawnId, pid: handle.pid }); }
          send(await nodeCommand.run("docker", args, options));
        } catch (error) { send({ error: String(error) }, 500); }
      });
    }
  }]
});
