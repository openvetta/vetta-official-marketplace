import { spawn } from "node:child_process";
/** The host's command API over real processes, for scripts and the preview page. */
export const nodeCommand = {
  run: (file: string, args: string[] = [], options: { timeoutMs?: number } = {}) => new Promise<{ stdout: string; stderr: string; exitCode: number | null }>((resolve, reject) => {
    const child = spawn(file, args, { stdio: ["ignore", "pipe", "pipe"], timeout: options.timeoutMs ?? 30_000 });
    let stdout = ""; let stderr = "";
    child.stdout.on("data", (data) => { stdout += data; }); child.stderr.on("data", (data) => { stderr += data; });
    child.on("error", reject); child.on("close", (exitCode) => resolve({ stdout, stderr, exitCode }));
  }),
  spawn: async (file: string, args: string[] = []) => {
    const child = spawn(file, args, { stdio: ["ignore", "pipe", "pipe"] });
    let output = ""; let exit: { exitCode: number | null; signal: string | null } | undefined;
    const listeners = new Set<(value: { exitCode: number | null; signal: string | null }) => void>();
    child.stdout.on("data", (data) => { output = (output + data).slice(-65536); }); child.stderr.on("data", (data) => { output = (output + data).slice(-65536); });
    child.on("close", (exitCode, signal) => { exit = { exitCode, signal }; for (const listener of listeners) listener(exit); });
    return {
      spawnId: String(child.pid), pid: child.pid ?? 0,
      stop: async () => { child.kill(); },
      status: async () => ({ running: !exit, pid: child.pid ?? 0, exit, recentOutput: output }),
      onExit: (listener: (value: { exitCode: number | null; signal: string | null }) => void) => { if (exit) listener(exit); else listeners.add(listener); return { dispose: () => listeners.delete(listener) }; }
    };
  }
};
