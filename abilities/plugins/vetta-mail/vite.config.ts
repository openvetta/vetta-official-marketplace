import tailwindcss from "@tailwindcss/vite";
import { vettaPluginFederation } from "@vetta-org/plugin-vite";
import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

export default defineConfig({
  base: "./",
  plugins: [
    {
      // The packer collects dist/assets, so the pinned service bundle travels there byte for byte.
      name: "vetta-mail-service",
      generateBundle() {
        for (const file of ["mail-service.cjs", "THIRD-PARTY-LICENSES.txt"]) {
          this.emitFile({ type: "asset", fileName: `assets/${file}`, source: readFileSync(new URL(`service/${file}`, import.meta.url)) });
        }
      }
    },
    tailwindcss(),
    vettaPluginFederation({ name: "vetta_mail", entry: "./src/index.tsx", hostUi: true, hostThemeUi: true })
  ],
  build: { assetsInlineLimit: 0 },
  esbuild: { jsx: "automatic", jsxImportSource: "react" },
  test: { environment: "jsdom", include: ["src/test/**/*.test.{ts,tsx}"] }
});
