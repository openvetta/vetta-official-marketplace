import tailwindcss from "@tailwindcss/vite";
import { readFileSync } from "node:fs";
import { vettaPluginFederation } from "@vetta-org/plugin-vite";
import { defineConfig } from "vite";

export default defineConfig({
  // Served from the plugin-specific dist directory; a relative base keeps emitted URLs on the plugin origin.
  base: "./",
  plugins: [
    {
      name: "vetta-billion-context-runtime-resources",
      generateBundle() {
        for (const source of ["detail.json", "detail.zh.json", "LICENSE"]) {
          this.emitFile({
            type: "asset",
            fileName: `assets/${source}`,
            source: readFileSync(new URL(source, import.meta.url))
          });
        }
      }
    },
    tailwindcss(),
    vettaPluginFederation({ name: "vetta_billion_context", entry: "./src/index.tsx" })
  ],
  build: { assetsInlineLimit: 0 },
  esbuild: { jsx: "automatic", jsxImportSource: "react" }
});
