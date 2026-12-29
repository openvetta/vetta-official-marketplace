import tailwindcss from "@tailwindcss/vite";
import { vettaPluginFederation } from "@vetta-org/plugin-vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  base: "./",
  plugins: [
    tailwindcss(),
    vettaPluginFederation({ name: "docker_console", entry: "./src/index.tsx", hostUi: true, hostThemeUi: true })
  ],
  esbuild: { jsx: "automatic", jsxImportSource: "react" },
  test: { environment: "jsdom", include: ["src/test/**/*.test.{ts,tsx}"] }
});
