import tailwindcss from "@tailwindcss/vite";
import { vettaPluginFederation } from "@vetta-org/plugin-vite";
import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

export default defineConfig({
  base: "./",
  plugins: [
    {
      // The packer collects dist/assets, so the pinned service bundle travels there byte for byte.
      name: "dbx-observatory-service",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "assets/dbx-service.cjs",
          source: readFileSync(new URL("service/dbx-service.cjs", import.meta.url)),
        });
      },
    },
    tailwindcss(),
    vettaPluginFederation({
      name: "dbx_observatory",
      entry: "./src/index.tsx",
      hostUi: true,
      hostThemeUi: true,
    }),
  ],
  build: { assetsInlineLimit: 0 },
  esbuild: { jsx: "automatic", jsxImportSource: "react" },
  test: { environment: "jsdom", include: ["src/test/**/*.test.{ts,tsx}"] },
});
